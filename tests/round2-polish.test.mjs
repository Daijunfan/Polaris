import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import { buildExportFollowUps, buildFunnel, cleanDirectionText, formatDisciplineText, publicActivityList, publicMessage, publicMessages, publicText, publicTool } from '../lib/presentation.js'
import { loadData } from '../lib/data.js'
import { splitMarkdownBlocks, updateIncrementalGfmTable, updateStreamingMarkdownBlocks } from '../src/utils/markdown-tables.js'
import { createAnswerStream, deliveryMessages } from '../server/delivery.js'
import { distributeColumnWidths, splitWideTable } from '../lib/export/table-layout.js'
import { renderPdf } from '../lib/export/pdf.js'
import { renderExcel } from '../lib/export/excel.js'
import { createExportService, buildWorkspaceReportExportPayload } from '../server/export.js'
import { validateExportArgs } from '../server/export-tool-def.js'
import { createStore } from '../server/store.js'
import { createConfig } from '../server/config.js'
import { createWorkbench } from '../server/workbench.js'
import { sanitizeModelMessages } from '../server/context.js'
import { buildInsights, isMentorSchemaTable } from '../lib/mentor-directory.js'
import { nameVariants, parseMonthlyStipendRange, parseStudentStipendForRadar, surnameVariants } from '../lib/insights.js'
import { createToolRuntime } from '../lib/tools.js'
import { normalizeProfile } from '../lib/profile.js'
import { MENTOR_FILTER_MAP, filterMentors, matchesMentorQuery } from '../lib/mentor-filters.js'
import { renameWithRetryAsync } from '../lib/fs-utils.js'
import { streamCompletion } from '../server/provider.js'
import { buildCustomDocument, buildDossierDocument, buildChatDocument, buildFromMentors, buildComparisonDocument, exportDocument } from '../lib/export/index.js'
import { nextStreamPrefix } from '../src/utils/stream-prefix.js'
import { createApplication, startServer } from '../server/index.mjs'
import { observeChat } from '../src/api.js'
import { runAgent } from '../server/agent.js'
import JSZip from 'jszip'

const rankingArtifact = {
  id: 'art-ranking',
  type: 'table',
  purpose: 'recommendation',
  title: '推荐名单',
  columns: [
    { key: 'name', label: '导师', type: 'string' },
    { key: 'college', label: '学院', type: 'string' },
  ],
  rows: [
    { name: '甲老师', college: '网络空间安全学院' },
    { name: '乙老师', college: '计算机学院' },
  ],
  sources: [],
}

test('publicMessage 保留安全的本地导出 url，剔除不安全 url；publicMessages 无前置用户轮次时保留正文', () => {
  const message = {
    id: 'm-files',
    role: 'assistant',
    status: 'complete',
    content: '',
    files: [
      { id: 'f1', name: '导出.xlsx', format: 'xlsx', url: '/api/exports/abc-123' },
      { id: 'f2', name: '报告.pdf', format: 'pdf', url: '/api/workbench/reports/rpt_42' },
      { id: 'f3', name: '外部.xlsx', format: 'xlsx', url: 'https://evil.example/steal' },
      { id: 'f4', name: '穿越.xlsx', format: 'xlsx', url: '/api/exports/../secret' },
      { id: 'f5', name: '脚本.xlsx', format: 'xlsx', url: 'javascript:alert(1)' },
    ],
  }
  const safe = publicMessage(message)
  assert.equal(safe.files.length, 5)
  assert.equal(safe.files.find(file => file.id === 'f1').url, '/api/exports/abc-123')
  assert.equal(safe.files.find(file => file.id === 'f2').url, '/api/workbench/reports/rpt_42')
  for (const id of ['f3', 'f4', 'f5']) {
    const file = safe.files.find(item => item.id === id)
    assert.ok(file, `${id} 应保留文件元数据`)
    assert.equal(Object.hasOwn(file, 'url'), false, `${id} 的不安全 url 应被剔除`)
  }

  const prose = '甲老师长期做人工智能安全，适合希望读博的同学。'
  const messages = publicMessages([{
    id: 'm-prose',
    role: 'assistant',
    status: 'complete',
    content: prose,
    artifacts: [rankingArtifact],
  }])
  assert.equal(messages.length, 1)
  assert.equal(messages[0].content, prose, '无前置用户轮次时不应清空正文')
  assert.equal(messages[0].artifacts.length, 1)
  assert.equal(messages[0].artifacts[0].rows.length, 2)
})

test('createAnswerStream 对标题与要点逐段增量发布，而不是等 finish 才输出', () => {
  const full = '### **甲老师**\n- 方向：人工智能安全\n- 毕业：要求合理。'
  const states = []
  const stream = createAnswerStream((text, content) => states.push({ text, content }))
  for (const ch of full) stream.write(ch)

  assert.ok(states.length > 1, `完成前应至少发布两次，实际 ${states.length} 次`)
  assert.ok(states.length >= 3, '应跨越多个 flush 增量推进')
  assert.ok(states.some(state => state.content.length < full.length), '中途应出现部分内容')
  assert.ok(states.every((state, index) => index === 0 || state.content.startsWith(states[index - 1].content)))
  assert.ok(states.every(state => state.content.length <= full.length))

  stream.finish()
  assert.equal(states.at(-1).content, full)
  assert.equal(states.map(state => state.text).join(''), full)
})

test('distributeColumnWidths 在狭窄权重下保证最小宽度与精确总和；splitWideTable 重复身份列并限制列数', () => {
  const widths = distributeColumnWidths([26, 26, 4, 4, 4, 4, 4], 515, 36)
  assert.equal(widths.length, 7)
  assert.ok(widths.every(width => width > 0), '每列宽度必须为正数')
  assert.ok(widths.every(width => width >= 36), `每列宽度应 >= 36，实际 ${widths.join(',')}`)
  const sum = widths.reduce((total, width) => total + width, 0)
  assert.ok(Math.abs(sum - 515) < 1e-6, `宽度总和应约等于 515，实际 ${sum}`)

  const columns = [
    { key: 'name', label: '导师' },
    { key: 'college', label: '学院' },
    ...Array.from({ length: 16 }, (_, index) => ({ key: `metric_${index}`, label: `指标${index}` })),
  ]
  const rows = [Object.fromEntries(columns.map(column => [column.key, `${column.key}-值`]))]
  const table = { title: '十八列宽表', columns, rows }
  const parts = splitWideTable(table, { maxCols: 7 })

  assert.equal(columns.length, 18)
  assert.equal(parts.length, 4, '18 列应按 7 列上限切成 4 张子表')
  for (const part of parts) {
    assert.ok(part.columns.length <= 7, `子表列数应 <= 7，实际 ${part.columns.length}`)
    assert.deepEqual(part.columns.slice(0, 2).map(column => column.key), ['name', 'college'])
    assert.deepEqual(part.rows, rows)
  }
  const restKeys = parts.flatMap(part => part.columns.slice(2).map(column => column.key))
  assert.equal(restKeys.length, 16)
  assert.equal(new Set(restKeys).size, 16, '其余列不应重复或丢失')
  assert.match(parts[1].title, /续表 2\/4/)
})

test('renderPdf({ engine: "pdfkit" }) 可渲染含 1500 字超长单元格的表格且产出合法 PDF', async () => {
  const marker = '唯一结尾标记。'
  const longCell = '长'.repeat(1500 - marker.length) + marker
  assert.equal(longCell.length, 1500)
  assert.ok(longCell.endsWith(marker))

  const doc = {
    title: '长单元格导出测试',
    tables: [{
      title: '超长文本表',
      columns: [
        { key: 'name', label: '姓名', type: 'string' },
        { key: 'note', label: '说明', type: 'string' },
      ],
      rows: [{ name: '甲老师', note: longCell }],
    }],
  }

  const buffer = await renderPdf(doc, { engine: 'pdfkit' })
  assert.ok(Buffer.isBuffer(buffer), '应返回 Buffer')
  assert.ok(buffer.length > 500, 'PDF 内容不应为空')
  assert.equal(buffer.subarray(0, 5).toString('ascii'), '%PDF-')
})

test('server/export.js 对缺失 from 引用显式报错，并为非导师聚合结果保留原列结构', async () => {
  const data = { mentors: [], profiles: [], exams: [], reviews: [], sources: [], metadata: { colleges: [] } }
  const service = createExportService({ getData: () => data, getWorkbench: () => null, getProfile: () => null })

  await assert.rejects(
    () => service.resolveExport({ format: 'md', from: 'missing_ref' }, { tables: {} }),
    /找不到查询结果引用 missing_ref/,
  )

  const runtime = {
    tables: {
      t1: {
        columns: [
          { key: 'college', label: '学院' },
          { key: 'n', label: '人数' },
        ],
        rows: [{ college: '网络空间安全学院', n: 3 }],
      },
    },
  }
  const resolved = await service.resolveExport({ format: 'md', from: 't1' }, runtime)
  assert.equal(resolved.kind, 'artifact', '聚合表应走 artifact 而非 mentors 结构')
  const body = String(resolved.body)
  assert.match(body, /\|\s*学院\s*\|\s*人数\s*\|/, '应保留聚合表的原始列标题')
  assert.match(body, /网络空间安全学院/)
  assert.match(body, /\|\s*网络空间安全学院\s*\|\s*3\s*\|/)
  assert.doesNotMatch(body, /导师姓名|mentor_name/)
})

test('createStore 按对话持久化往返，并区分活跃/过期 PID 锁且释放后清理锁文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-round2-store-'))
  try {
    const store = createStore(dir)
    const created = store.create()
    const chat = store.get(created.id)
    assert.ok(chat)
    chat.title = '持久化往返测试'
    chat.messages.push(
      { id: 'u1', role: 'user', content: '甲老师的研究方向是什么？' },
      { id: 'a1', role: 'assistant', content: '人工智能安全。' },
    )
    store.save(chat)

    assert.ok(fs.existsSync(path.join(dir, 'chats', `${created.id}.json`)))
    assert.ok(fs.existsSync(path.join(dir, 'chats-index.json')))

    const reopened = createStore(dir)
    const loaded = reopened.get(created.id)
    assert.ok(loaded, '重新打开数据目录后应能读取该对话')
    assert.equal(loaded.title, '持久化往返测试')
    assert.equal(loaded.messages.length, 2)
    assert.equal(loaded.messages[0].content, '甲老师的研究方向是什么？')
    assert.equal(loaded.messages[1].content, '人工智能安全。')
    assert.equal(reopened.list().some(item => item.id === created.id), true)

    // 活跃的外部 PID 锁：拒绝接管
    const lockPath = path.join(dir, 'polaris.lock')
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.ppid, startedAt: new Date().toISOString() }), 'utf8')
    assert.notEqual(process.ppid, process.pid)
    const liveLockStore = createStore(dir)
    assert.throws(
      () => liveLockStore.acquireLock(),
      error => error?.code === 'DATA_DIR_LOCKED' && new RegExp(`PID ${process.ppid}`).test(error.message),
    )
    assert.ok(fs.existsSync(lockPath), '活跃锁文件不应被删除')
    fs.unlinkSync(lockPath)

    // 过期 PID 锁：应被回收并成功获取
    fs.writeFileSync(lockPath, JSON.stringify({ pid: 9_999_999, startedAt: new Date().toISOString() }), 'utf8')
    const staleLockStore = createStore(dir)
    assert.equal(staleLockStore.acquireLock(), true)
    assert.ok(fs.existsSync(lockPath))
    assert.equal(JSON.parse(fs.readFileSync(lockPath, 'utf8')).pid, process.pid, '锁应更新为当前进程')
    staleLockStore.releaseLock()
    assert.equal(fs.existsSync(lockPath), false, 'releaseLock 应清理锁文件')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('nextStreamPrefix 平滑推进，不拆代理对，也不暴露未闭合的 ** 标记', () => {
  const target = '开头说明。**加粗重点**随后继续，😀 表情与更多正文。'
  let current = ''
  let steps = 0
  while (current !== target && steps < 100) {
    const next = nextStreamPrefix(target, current.length)
    assert.ok(next.startsWith(current), '下一帧必须保持已有前缀')
    assert.ok(next.length > current.length, '每次推进都应增长')
    assert.doesNotMatch(next, /[\uD800-\uDBFF]$/, '不得以孤立高代理项结尾')
    assert.equal((next.match(/\*\*/g) || []).length % 2, 0, '不得留下未闭合的 **')
    current = next
    steps += 1
  }
  assert.equal(current, target)
  assert.ok(steps > 1, `应分多帧平滑推进，实际 ${steps} 帧`)

  // 强制落点位于代理对中间（高代理项后）
  const emojiTarget = 'x'.repeat(20) + '😀' + 'y'.repeat(20)
  const adjusted = nextStreamPrefix(emojiTarget, 15)
  assert.equal(adjusted.length, 22)
  assert.ok(adjusted.endsWith('😀'))
  assert.equal(/[\uD800-\uDBFF]$/.test(adjusted), false)

  // 强制落点位于 ** 标记内部时，应在 48 字符内补齐闭合标记
  const bold = '前言内容 **加粗文本** 后续。'
  const boldChunk = nextStreamPrefix(bold, 4)
  assert.equal(boldChunk, '前言内容 **加粗文本**')
  assert.equal((boldChunk.match(/\*\*/g) || []).length, 2)

  // 落点位于 Markdown 表格首行时原子推进至首条数据行，避免闪现裸管道表头
  const mdTable = '说明：\n| 导师 | 学院 |\n| --- | --- |\n| 付俊松 | 网安院 |\n| 南国顺 | 网安院 |'
  const tableChunk = nextStreamPrefix(mdTable, 4)
  assert.ok(tableChunk.includes('| 付俊松 | 网安院 |'), `应原子推进至首条数据行，实际：${tableChunk}`)

  // 支持按 maxStep 精确限速平滑流式推进，并保留对短推荐正文（如“网安导师推荐”）的展示
  const longText = '网络空间安全学院重点推荐付俊松、杨文川、刘建毅、李晖、朱洪亮五位导师，各自特点清晰，按个人就业或读博偏好取舍即可。'
  let paced = ''
  let pacedFrames = 0
  while (paced.length < longText.length && pacedFrames < 200) {
    const next = nextStreamPrefix(longText, paced.length, { maxStep: 2 })
    assert.ok(next.length > paced.length)
    paced = next
    pacedFrames += 1
  }
  assert.equal(paced, longText)
  assert.ok(pacedFrames >= 20, `限速流式应平滑分多帧推进，实际仅 ${pacedFrames} 帧`)

  const shortRankMsg = publicMessage({
    id: 'm-short-rank',
    role: 'assistant',
    status: 'complete',
    content: '推荐付俊松与杨文川两位导师，管理宽松且可实习。',
    artifacts: [{
      id: 'art-5',
      type: 'table',
      purpose: 'recommendation',
      title: '网安学院推荐',
      columns: [{ key: '推荐序', label: '推荐序', type: 'number', role: 'ordinal' }, { key: 'name', label: '导师', type: 'string' }],
      rows: Array.from({ length: 5 }, (_, idx) => ({ 推荐序: idx + 1, name: `导师${idx + 1}` })),
    }],
    sources: [],
  }, { question: '网安导师推荐' })
  assert.match(shortRankMsg.content, /付俊松/, '短推荐名单（如“网安导师推荐”）应保留流式总结正文')
})

test('Round 3: legacy chats.json 迁移保留全部历史对话且同进程双 Store 互斥锁生效', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-round3-mig-'))
  try {
    const legacy = [
      { id: 'c-a', title: '对话A', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', messages: [{ id: 'u1', role: 'user', content: 'A' }] },
      { id: 'c-b', title: '对话B', createdAt: '2026-01-02T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', messages: [{ id: 'u2', role: 'user', content: 'B' }] },
      { id: 'c-c', title: '对话C', createdAt: '2026-01-03T00:00:00Z', updatedAt: '2026-01-03T00:00:00Z', messages: [{ id: 'u3', role: 'user', content: 'C' }] },
    ]
    fs.writeFileSync(path.join(dir, 'chats.json'), JSON.stringify(legacy), 'utf8')

    const s1 = createStore(dir, { lock: { port: 9101 } })
    const chatA = s1.get('c-a')
    chatA.title = '对话A已改'
    s1.save(chatA)

    // 同进程第二个带锁 Store 必须被阻止并抛出 DATA_DIR_LOCKED
    assert.throws(
      () => createStore(dir, { lock: { port: 9102 } }),
      err => err?.code === 'DATA_DIR_LOCKED',
    )
    s1.releaseLock()

    // 重新打开后 A、B、C 三个历史对话均完整存在
    const s2 = createStore(dir, { lock: { port: 9103 } })
    assert.equal(s2.get('c-a')?.title, '对话A已改')
    assert.equal(s2.get('c-b')?.title, '对话B')
    assert.equal(s2.get('c-c')?.title, '对话C')
    assert.equal(s2.list().length, 3)
    s2.releaseLock()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Round 3: sanitizeModelMessages 清理未配对 tool_calls 并保留完整工具轮次', () => {
  const dirty = [
    { role: 'user', content: '查导师' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'search', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'tc1', content: '{"ok":true}' },
    { role: 'assistant', content: '已完成第一轮。' },
    { role: 'user', content: '再查一下' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'tc2', type: 'function', function: { name: 'query', arguments: '{}' } }] },
  ]
  const clean = sanitizeModelMessages(dirty)
  assert.equal(clean.length, 5)
  assert.equal(clean.some(m => m.tool_calls?.some(t => t.id === 'tc2')), false)
  assert.equal(clean.some(m => m.tool_calls?.some(t => t.id === 'tc1')), true)
})

test('Round 3: 流式交付逐字输入无单字前缀/单竖线 DSML 泄漏，正常条件句流式推进且表后非表格行继续受守卫', () => {
  const streamed = []
  const sample = '以上信息仅供参考，如有出入请自行核实。<|DSML|invoke name="x"></|DSML|invoke>|DSML|function_calls>付老师专注系统安全。'
  const stream = createAnswerStream((_t, content) => streamed.push(content))
  for (const ch of sample) stream.write(ch)
  stream.finish()
  assert.ok(streamed.every(s => !s.includes('仅供参考') && !s.includes('自行核实') && !s.includes('DSML')), `流式输出出现泄漏：${JSON.stringify(streamed)}`)
  assert.match(streamed.at(-1), /付老师专注系统安全/)

  // 正常中文条件建议句不得卡住到句号才输出
  const proseStates = []
  const normalProse = '如果你更希望做系统研究，可以优先考虑分布式存储和数据库内核方向，同时留意导师是否提供相关的长期项目。'
  const proseStream = createAnswerStream((_t, content) => proseStates.push(content))
  for (const ch of normalProse.slice(0, 40)) proseStream.write(ch)
  assert.ok(proseStates.length >= 3, `正常条件建议句前40字应多次流式发布，实际 ${proseStates.length} 次`)
  for (const ch of normalProse.slice(40)) proseStream.write(ch)
  proseStream.finish()
  assert.equal(proseStates.at(-1), normalProse)

  // 独立 Markdown 表格逐字输入时未完成行必须缓冲，不可逐格半残输出；表后防御套话继续受守卫
  const tblStates = []
  const tblStream = createAnswerStream((_t, content) => tblStates.push(content))
  const withTail = '| 导师 | 方向 |\n| --- | --- |\n| 付俊松 | 网安 |\n| 乙老师 | 系统 |\n如果以上信息有出入请自行核实。\n'
  for (const ch of withTail) tblStream.write(ch)
  tblStream.finish()
  assert.ok(tblStates.every(s => !/\|\s*乙(?:老)?(?:师)?(?:\s*\|)?\s*$/.test(s)), `表格未完整行不应半残泄漏：${JSON.stringify(tblStates)}`)
  assert.ok(tblStates.every(s => !s.includes('自行核实') && !s.includes('如果以上')), '表格后续防御套话不应泄漏')
})

test('Round 3: 083900 专业代码不转逗号数值，混合阅读顺序准确，Excel 含正文页，同名导师导出报错', async () => {
  const md = [
    '引言段落内容。',
    '',
    '> 关键提示引用。',
    '',
    '| 专业代码 | 专业名称 | 均分 |',
    '| --- | --- | --- |',
    '| 083900 | 网络空间安全 | 382 |',
    '',
    '表格后续分析。',
  ].join('\n')
  const doc = buildCustomDocument({ title: '顺序与代码测试', content: md })
  for (const fmt of ['md', 'txt', 'html']) {
    const out = await exportDocument(doc, fmt)
    assert.ok(out.body.includes('083900'), `${fmt} 应保留 083900`)
    assert.ok(!out.body.includes('83,900'), `${fmt} 不应将 083900 转为 83,900`)
    const p1 = out.body.indexOf('引言段落内容')
    const p2 = out.body.indexOf('关键提示引用')
    const p3 = out.body.indexOf('083900')
    const p4 = out.body.indexOf('表格后续分析')
    assert.ok(p1 >= 0 && p1 < p2 && p2 < p3 && p3 < p4, `${fmt} 顺序错误: ${[p1, p2, p3, p4]}`)
  }

  // isMentorSchemaTable 拒绝含衍生聚合列的表，接受标准导师表
  assert.equal(isMentorSchemaTable({ columns: [{ key: 'mentor_name' }, { key: '录取汇总' }], rows: [{ mentor_name: '付俊松', 录取汇总: 5 }] }), false)
  assert.equal(isMentorSchemaTable({ columns: [{ key: 'name' }, { key: 'college' }, { key: 'rating' }], rows: [{ name: '付俊松', college: '网络空间安全学院', rating: 5 }] }), true)

  // 同名跨院导师导出时必须报错提示指定学院，不静默选第一个
  const dupData = {
    mentors: [
      { mentor_id: 'm1', name: '张伟', college: '计算机学院', rating: 5 },
      { mentor_id: 'm2', name: '张伟', college: '网络空间安全学院', rating: 4 },
    ],
    profiles: [],
    exams: [],
    reviews: [],
    sources: [],
    metadata: { colleges: ['计算机学院', '网络空间安全学院'] },
  }
  const svc = createExportService({ getData: () => dupData, getWorkbench: () => null, getProfile: () => null })
  await assert.rejects(
    () => svc.resolveExport({ kind: 'dossier', format: 'md', mentor: { name: '张伟' } }),
    /多个学院.*计算机学院.*网络空间安全学院|学院/,
  )
})

test('Round 4: 损坏的历史对话 JSON 不阻断应用启动，并正确隔离损坏条目', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-r4-corrupt-'))
  let running
  try {
    const s = createStore(dir)
    const okChat = s.get(s.create().id)
    okChat.title = '正常对话'
    okChat.messages.push({ id: 'u1', role: 'user', content: '正常内容' })
    s.save(okChat)

    const badChat = s.get(s.create().id)
    badChat.title = '损坏运行中对话'
    badChat.messages.push(
      { id: 'u2', role: 'user', content: '提问' },
      { id: 'a2', role: 'assistant', status: 'running', content: '未完成' },
    )
    s.save(badChat)
    s.flush()
    // 人工损坏 badChat 文件，同时 chats-index.json 中该对话标记为 hasRunning: true
    fs.writeFileSync(path.join(dir, 'chats', `${badChat.id}.json`), '{broken-json', 'utf8')

    running = await startServer({ dataDir: dir, port: 0, registerSignals: false })
    await new Promise(resolve => setImmediate(resolve))

    const list = running.app.store.list()
    assert.equal(list.some(item => item.id === okChat.id), true, '正常对话仍应可读')
    assert.equal(list.some(item => item.id === badChat.id), false, '损坏对话应被安全隔离出列表')
    assert.equal(running.app.store.get(okChat.id)?.title, '正常对话')
  } finally {
    if (running) await running.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Round 4: 回收锁活跃时即使超过 5 秒也不被抢占，陈旧锁回收后原子清理', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-r4-lock-'))
  const lockPath = path.join(dir, 'polaris.lock')
  const recoverPath = path.join(dir, 'polaris.lock.recover')
  try {
    // 1) 活跃进程持有的 recover 锁即使 mtime 超过 10 秒也不得被抢占或删除
    fs.writeFileSync(lockPath, JSON.stringify({ ownerId: 'dead-1', pid: 9_999_999, startedAt: new Date().toISOString() }), 'utf8')
    fs.writeFileSync(recoverPath, JSON.stringify({ ownerId: 'live-rec', pid: process.ppid, at: Date.now() - 20_000 }), 'utf8')
    const oldDate = new Date(Date.now() - 20_000)
    fs.utimesSync(recoverPath, oldDate, oldDate)
    const blocked = createStore(dir)
    assert.throws(() => blocked.acquireLock({ port: 9410 }), err => err?.code === 'DATA_DIR_LOCKED')
    assert.equal(JSON.parse(fs.readFileSync(recoverPath, 'utf8')).ownerId, 'live-rec', '不得删除活跃进程持有的 recovery 锁')
    fs.unlinkSync(recoverPath)

    // 2) 释放后陈旧锁可正常回收并阻止第二个写者
    const s1 = createStore(dir)
    const s2 = createStore(dir)
    assert.equal(s1.acquireLock({ port: 9411 }), true)
    assert.throws(() => s2.acquireLock({ port: 9412 }), err => err?.code === 'DATA_DIR_LOCKED')
    assert.equal(JSON.parse(fs.readFileSync(lockPath, 'utf8')).port, 9411)
    assert.equal(fs.existsSync(recoverPath), false, '回收锁应被持有者安全清理')
    s1.releaseLock()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Round 4: Store 索引保持精简、O(1) 增量搜索日志生效、持久化失败保留 dirty 并在恢复后写盘', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-r4-store-'))
  try {
    const store = createStore(dir)
    const pinned = store.get(store.create().id)
    pinned.title = '正在运行的对话'
    pinned.messages.push({ id: 'u-pin', role: 'user', content: '关键词_ALPHA_UNIQUE_TOKEN' })
    store.save(pinned)
    store.pin(pinned.id)

    for (let i = 0; i < 70; i++) {
      const c = store.get(store.create().id)
      c.title = `普通对话-${i}`
      c.messages.push({ id: `u-${i}`, role: 'user', content: `内容 ${i}` })
      store.save(c)
    }
    store.flush()

    // chats-index.json 不嵌入 searchText；增量搜索日志 chats-search.ndjson 正确支持正/反查
    const indexRaw = JSON.parse(fs.readFileSync(path.join(dir, 'chats-index.json'), 'utf8'))
    assert.ok(Array.isArray(indexRaw) && indexRaw.length >= 71)
    assert.equal(Object.hasOwn(indexRaw[0], 'searchText'), false, 'chats-index.json 不应内嵌 searchText')
    assert.ok(fs.existsSync(path.join(dir, 'chats-search.ndjson')), '应使用 O(1) 增量搜索日志 chats-search.ndjson')
    const hit = store.list({ query: 'ALPHA_UNIQUE_TOKEN' })
    assert.equal(hit.length, 1, '精准关键词搜索应只命中 1 条对话')
    assert.equal(hit[0].id, pinned.id)
    assert.equal(store.list({ query: 'NONEXISTENT_QUERY_ZZZ' }).length, 0, '不存在关键词应返回 0 条')

    // 真实注入写入失败：chats/<id>.json 写入失败时，index 不得抢跑，且恢复后 flush 成功落盘
    let failWrites = true
    const faultyStore = createStore(dir, {
      renameSync(src, dst) {
        if (failWrites && String(dst).endsWith(`${pinned.id}.json`)) {
          const err = new Error('EACCES injected')
          err.code = 'EIO'
          throw err
        }
        return fs.renameSync(src, dst)
      },
    })
    const target = faultyStore.get(pinned.id)
    target.messages.push({ id: 'a-done', role: 'assistant', status: 'complete', content: '持久落盘内容_OK' })
    assert.throws(() => faultyStore.save(target), /EACCES injected/)
    assert.ok(faultyStore.lastError(), '写入失败后应记录 lastError')
    // 解除故障后 flush 必须把脏对话与索引同步落盘
    failWrites = false
    faultyStore.flush()
    assert.equal(faultyStore.lastError(), null)
    const reopened = createStore(dir)
    assert.equal(reopened.get(pinned.id)?.messages.at(-1)?.content, '持久落盘内容_OK')
    assert.equal(reopened.list({ query: 'ALPHA_UNIQUE_TOKEN' }).length, 1, '重启后增量日志搜索仍命中')
    store.unpin(pinned.id)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Round 4: observeChat 遇到重复无进展 sync + 提前 EOF 时不会无限重置重试计数', async () => {
  const origFetch = globalThis.fetch
  const origSetTimeout = globalThis.setTimeout
  let calls = 0
  const encoder = new TextEncoder()
  globalThis.setTimeout = (fn, _ms, ...args) => origSetTimeout(fn, 1, ...args)
  globalThis.fetch = async () => {
    calls += 1
    const chunk = `event: sync\ndata: ${JSON.stringify({ id: 'c1', running: true, messages: [{ id: 'a1', status: 'running', content: '半截', tools: [], activity: [], artifacts: [] }] })}\n\n`
    return {
      ok: true,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(chunk))
          controller.close()
        },
      }),
    }
  }
  try {
    const controller = new AbortController()
    await assert.rejects(
      () => observeChat('c1', () => {}, controller.signal),
      /与本地服务断连时间过长/,
    )
    assert.equal(calls, 15, `应在 15 次无进展重连后终止，实际 ${calls} 次`)
  } finally {
    globalThis.fetch = origFetch
    globalThis.setTimeout = origSetTimeout
  }
})

test('Round 4: runAgent 初始 store.save 失败时优雅转入 error 状态不卡死 running', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-r4-agent-'))
  try {
    const baseStore = createStore(dir)
    const chat = baseStore.get(baseStore.create().id)
    let saveCalls = 0
    const flakyStore = {
      ...baseStore,
      save(target) {
        saveCalls += 1
        if (saveCalls === 1) throw new Error('模拟磁盘只读错误')
        return baseStore.save(target)
      },
    }
    const events = []
    await assert.rejects(
      () => runAgent({
        chat,
        text: '测试提问',
        data: { mentors: [], profiles: [], exams: [], reviews: [], sources: [], metadata: { colleges: [], scope: 'test' } },
        config: { provider: 'openai', apiKey: 'test', baseUrl: 'http://127.0.0.1:1', model: 'test', reasoningEffort: 'off' },
        store: flakyStore,
        emit: (name, payload) => events.push({ name, payload }),
        signal: new AbortController().signal,
      }),
      /模拟磁盘只读错误/,
    )
    const last = chat.messages.at(-1)
    assert.equal(last.role, 'assistant')
    assert.equal(last.status, 'error', '初始保存失败后 assistant 必须转入 error 状态而非永久 running')
    assert.match(last.error, /模拟磁盘只读错误/)
    assert.equal(events.some(e => e.name === 'start'), true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Round 4: 导出全维度回归（非 Excel 去重、语义正文表、include_notes=false、查询列保留、** 不拆单星）', async () => {
  // 1) nextStreamPrefix 不得在 ** 中间截断输出单个 *
  const boldSentence = '推荐**甲老师**优先考虑，科研平台强。'
  let cur = ''
  for (let i = 0; i < 40 && cur !== boldSentence; i++) {
    const nxt = nextStreamPrefix(boldSentence, cur.length)
    assert.ok(!/(?<!\*)\*(?!\*)$/.test(nxt), `不得以单个 * 结尾：${JSON.stringify(nxt)}`)
    cur = nxt
  }
  assert.equal(cur, boldSentence)

  // 2) 自定义文档含标题为“录取记录”的表格时，Excel 仍必须保留正文与分析工作表
  const customDoc = buildCustomDocument({
    title: '录取分析',
    content: '这是正文分析段落。\n\n| 姓名 | 分数 |\n| --- | --- |\n| 学生甲 | 390 |',
    tables: [{ title: '录取记录', columns: [{ key: 'name', label: '姓名' }], rows: [{ name: '学生甲' }] }],
  })
  const xlsxOut = await exportDocument(customDoc, 'xlsx')
  const zip = await JSZip.loadAsync(xlsxOut.body)
  const wbXml = await zip.file('xl/workbook.xml').async('string')
  assert.match(wbXml, /正文与分析/, '自定义文档即使表格名为“录取记录”，Excel 仍应生成正文与分析表')

  // 3) 导师档案与对话的非 Excel 导出不重复输出 excelOnly 多表，而 Excel 保留完整多工作表
  const data = {
    mentors: [{
      mentor_id: 'm1',
      name: '付俊松',
      college: '网络空间安全学院',
      group: '信安中心',
      rating: 5,
      review_text: '导师非常温和且鼓励发顶会。',
      research_areas: '网络安全',
    }],
    profiles: [{ mentor_id: 'm1', name: '付俊松', college: '网络空间安全学院', title: '副教授', contact_email: 'fjs@bupt.edu.cn' }],
    exams: [{ mentor_id: 'm1', name: '付俊松', college: '网络空间安全学院', student_name: '学生甲', year: 2025, major_name: '网安', admission_type: '统考', initial_score: 388 }],
    reviews: [],
    sources: [],
    metadata: { colleges: ['网络空间安全学院'] },
  }
  const wbItem = { key: 'm1', name: '付俊松', college: '网络空间安全学院', bucket: 'primary', status: 'emailed', note: '秘密个人备注内容XYZ' }
  const detail = {
    ...data.mentors[0],
    professional_title: '副教授',
    contact_email: 'fjs@bupt.edu.cn',
    admissions: [{ year: 2025, major_name: '网安', admission_type: '统考', initial_score: 388, student_name: '学生甲' }],
  }
  const dossierWithNotes = buildDossierDocument({ detail, savedItem: wbItem, includeNotes: true })
  const dossierNoNotes = buildDossierDocument({ detail, savedItem: wbItem, includeNotes: false })
  const mdWithNotes = (await exportDocument(dossierWithNotes, 'md')).body
  const mdNoNotes = (await exportDocument(dossierNoNotes, 'md')).body
  assert.ok(mdWithNotes.includes('秘密个人备注内容XYZ'), 'includeNotes=true 应包含个人备注')
  assert.ok(!mdNoNotes.includes('秘密个人备注内容XYZ'), 'includeNotes=false 不得泄露个人备注')
  // 非 Excel 不应重复渲染 excelOnly 的“导师档案 / 历史录取明细 / 学生评价与研究摘要”表
  assert.equal((mdNoNotes.match(/fjs@bupt\.edu\.cn/g) || []).length, 1, 'Markdown 档案中邮箱只应出现一次，不应被 excelOnly 表重复输出')

  // 对话导出非 Excel 同样不应把“对话摘要”作为尾表再 dump 一遍
  const chatDoc = buildChatDocument({
    chat: {
      title: '对话去重测试',
      messages: [
        { role: 'user', content: '问题唯一标记QQQ' },
        { role: 'assistant', status: 'complete', content: '回答唯一标记AAA' },
      ],
    },
  })
  for (const fmt of ['md', 'txt', 'html']) {
    const out = await exportDocument(chatDoc, fmt)
    assert.equal((out.body.match(/问题唯一标记QQQ/g) || []).length, 1, `${fmt} 对话导出不应重复输出用户提问`)
    assert.equal((out.body.match(/回答唯一标记AAA/g) || []).length, 1, `${fmt} 对话导出不应重复输出助手回答`)
  }
  // Word (docx) 也不应重复输出同一小节标题与对话摘要
  const docxOut = await exportDocument(chatDoc, 'docx')
  const docxZip = await JSZip.loadAsync(docxOut.body)
  const docXml = await docxZip.file('word/document.xml').async('string')
  assert.equal((docXml.match(/回答唯一标记AAA/g) || []).length, 1, 'docx 对话导出不应重复输出 excelOnly 摘要表')

  // 4) server/export.js 消费 query ref 时保留显式查询列（如 review_text）
  const svc = createExportService({
    getData: () => data,
    getWorkbench: () => ({
      detail: () => ({ ...data.mentors[0], ...wbItem }),
      snapshot: () => ({ items: [wbItem], comparison: [{ ...data.mentors[0], ...wbItem }], fields: ['rating', 'research_areas'] }),
    }),
    getProfile: () => null,
  })
  const runtime = {
    tables: {
      q1: {
        columns: [
          { key: 'name', label: '导师' },
          { key: 'college', label: '学院' },
          { key: 'review_text', label: '完整评价' },
        ],
        rows: [{ name: '付俊松', college: '网络空间安全学院', review_text: '导师非常温和且鼓励发顶会。' }],
      },
    },
  }
  const fromQuery = await svc.resolveExport({ format: 'md', from: 'q1' }, runtime)
  assert.ok(String(fromQuery.body).includes('导师非常温和且鼓励发顶会。'), '未显式指定 fields 时 from 导出应保留原查询表的显式列')

  // 对比导出 include_notes=false 时同样剔除个人备注
  const cmpNoNotes = await svc.resolveExport({ kind: 'comparison', format: 'md', keys: [wbItem.key], include_notes: false }, runtime)
  assert.ok(!String(cmpNoNotes.body).includes('秘密个人备注内容XYZ'), 'comparison include_notes=false 应剔除备注')
})

test('Round 5: workspace report 统一校验、Ollama 重启保持配置、批量移除原子撤销与 PDF 降级不空页', async () => {
  // 1) workspace report 4 种多格式导出全部通过 Ajv 校验（含 fields 与 include_notes）
  for (const format of ['xlsx', 'pdf', 'docx', 'txt']) {
    const payload = buildWorkspaceReportExportPayload({
      action: 'report',
      format,
      scope: 'library',
      mentors: [{ name: '付俊松', college: '网络空间安全学院' }],
      fields: ['rating', 'internship'],
      include_notes: false,
    }, { forTool: true })
    assert.equal(validateExportArgs(payload), true, `${format} workspace report 必须通过 Ajv 校验：${JSON.stringify(validateExportArgs.errors)}`)
    assert.equal(payload.kind, 'mentors', '显式传入 mentors 时不得退化为整库 preset')
  }

  // 显式指定 fields:['note','contact_status'] 但 include_notes:false 时，导出层仍必须剥离私人备注
  const builtNoNotes = buildFromMentors({
    rows: [{ name: '付俊松', college: '网络空间安全学院', rating: 5, note: '私人绝密备注_999', status: 'contacted' }],
    fields: ['rating', 'note', 'contact_status'],
    includeNotes: false,
  })
  const mdOut = await exportDocument(builtNoNotes, 'md')
  assert.ok(!mdOut.body.includes('私人绝密备注_999'), 'includeNotes=false 即使显式指定 fields 也不得泄漏备注')

  // 2) Electron 大列表 PDF 降级到 pdfkit 时必须保留真实数据，缺少 resolveDocument 时显式报错
  const pdfBuf = await renderPdf(null, {
    engine: 'pdfkit',
    preRenderedHtml: '<h1>ignored</h1>',
    resolveDocument: () => builtNoNotes,
  })
  assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-')
  assert.ok(pdfBuf.length > 1000 && /\/Type\s*\/Page\b/.test(pdfBuf.toString('latin1')))
  await assert.rejects(() => renderPdf(null, { engine: 'pdfkit' }), /PDF 渲染降级失败/)

  // 3) 对比文档带 conclusion / snapshots 导出 Excel 时保留“对比摘要与结论”工作表
  const cmpDoc = buildComparisonDocument({
    rows: [
      { name: '付俊松', college: '网络空间安全学院', rating: 5 },
      { name: '南国顺', college: '网络空间安全学院', rating: 5 },
    ],
    fields: ['rating'],
    conclusion: '最终结论标记_CONC_777',
    snapshots: [{ name: '一志愿方案_SNAP_888', createdAt: '2026-01-01T00:00:00Z', count: 2, goal: 'research' }],
  })
  const cmpXlsx = await exportDocument(cmpDoc, 'xlsx')
  const cmpZip = await JSZip.loadAsync(cmpXlsx.body)
  const cmpWbXml = await cmpZip.file('xl/workbook.xml').async('string')
  assert.match(cmpWbXml, /对比摘要与结论/, 'Excel 对比导出应保留结论与历史方案工作表')

  // 4) 本地 Ollama 留空密钥保存后，重启重新加载配置仍为 configured: true
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-r5-ollama-'))
  try {
    const store1 = createStore(dir)
    const cfg1 = createConfig(store1, {})
    const cand = cfg1.candidate({ baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '', model: 'qwen2.5:14b' })
    cfg1.save(cand, { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '', model: 'qwen2.5:14b' }, [{ id: 'qwen2.5:14b' }])
    const cfg2 = createConfig(createStore(dir), {})
    assert.equal(cfg2.publicConfig().configured, true, '重启后本地 Ollama 应保持已配置状态')
    assert.equal(cfg2.effective().apiKey, 'ollama')

    // 5) 批量移出 2 位导师 + 1 次 undo 必须原子恢复全部 2 位导师及备注
    const sampleData = {
      mentors: [
        { mentor_id: 'm1', name: '甲老师', college: '网络空间安全学院', rating: 5, source_ids: [] },
        { mentor_id: 'm2', name: '乙老师', college: '计算机学院', rating: 4, source_ids: [] },
      ],
      profiles: [],
      exams: [],
      reviews: [],
      sources: [],
      metadata: { colleges: ['网络空间安全学院', '计算机学院'], year: 2026 },
    }
    const wb = createWorkbench({ data: sampleData, store: store1 })
    wb.execute({ action: 'note', mentors: [{ name: '甲老师' }, { name: '乙老师' }], note: '批量备注_OK' })
    assert.equal(wb.snapshot().items.length, 2)
    wb.execute({ action: 'remove', mentors: [{ name: '甲老师' }, { name: '乙老师' }] })
    assert.equal(wb.snapshot().items.length, 0)
    wb.execute({ action: 'undo' })
    assert.equal(wb.snapshot().items.length, 2, '一次撤销应恢复批量移除的全部两位导师')
    assert.ok(wb.snapshot().items.every(item => item.note === '批量备注_OK'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Round 5: 流式交付不泄漏未闭合加粗、支持 * 列表与无前导竖线表格，且 8000 字保持线性耗时', () => {
  // 1) 未闭合 ** 遇到句号也不得抢先输出半截加粗
  const boldEvents = []
  const boldStream = createAnswerStream((_t, c) => boldEvents.push(c))
  for (const ch of '**优先考虑甲老师。') boldStream.write(ch)
  assert.equal(boldEvents.length, 0, `未闭合加粗遇句号前不应发布：${JSON.stringify(boldEvents)}`)
  for (const ch of '**其次关注乙老师。') boldStream.write(ch)
  boldStream.finish()
  assert.equal(boldEvents.at(-1), '**优先考虑甲老师。**其次关注乙老师。')

  // 2) * 无序列表逐项流式发布，不误判为斜体
  const starEvents = []
  const starStream = createAnswerStream((_t, c) => starEvents.push(c))
  const starSample = '* 第一项是系统安全方向研究\n* 第二项是网络协议分析\n'
  for (const ch of starSample) starStream.write(ch)
  assert.ok(starEvents.length >= 2, `* 无序列表应在 finish 前增量发布，实际 ${starEvents.length} 次`)
  starStream.finish()
  assert.equal(starEvents.at(-1), starSample.trim())

  // 3) 无前导竖线 GFM 表格逐字输入时未完成行必须缓冲
  const gfmEvents = []
  const gfmStream = createAnswerStream((_t, c) => gfmEvents.push(c))
  const unpiped = '导师 | 方向\n--- | ---\n甲老师 | 系统安全\n乙老师 | 网络协议\n'
  for (const ch of unpiped) gfmStream.write(ch)
  gfmStream.finish()
  assert.ok(gfmEvents.every(s => !/\n乙(?:老师)?(?:\s*\|)?\s*$/.test(s)), `无前导竖线表格不应半行泄漏：${JSON.stringify(gfmEvents)}`)

  // 4) 超长（400字）表格首行在 nextStreamPrefix 中原子完整推进
  const longCell = '详细研究方向与培养说明'.repeat(35)
  const longTable = `说明：\n| 导师 | 详情 |\n| --- | --- |\n| 甲老师 | ${longCell} |\n| 乙老师 | 简短 |`
  const frame = nextStreamPrefix(longTable, 4)
  assert.ok(frame.includes(`| 甲老师 | ${longCell} |`), '超长表格行应原子完整呈现，不截断单元格')

  // 5) 8000 字多段流式交付保持线性 O(N) 性能
  const para = '导师在网络空间安全与系统研究方向长期深耕，组内项目充实且尊重学生个人发展规划。'.repeat(5) + '\n\n'
  const big = para.repeat(40)
  const t0 = performance.now()
  let lastOut = ''
  const perfStream = createAnswerStream((_t, c) => { lastOut = c })
  for (let i = 0; i < big.length; i += 4) perfStream.write(big.slice(i, i + 4))
  perfStream.finish()
  const elapsed = performance.now() - t0
  assert.ok(lastOut.length > 7000)
  assert.ok(elapsed < 400, `8000 字流式交付耗时应保持线性 (<400ms)，实际 ${Math.round(elapsed)}ms`)
})

test('Round 6: 重生成持久化失败保留旧回答、EBUSY 不误隔离、工作台事务回滚与过期 key 容错', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-r6-durability-'))
  const origFetch = globalThis.fetch
  try {
    // 1) GPT P0-01: 重生成（replacesMessageId）在终态 store.save 失败时不得删除旧的已完成回答
    const store = createStore(dir)
    const created = store.create()
    const chat = store.get(created.id)
    chat.messages.push(
      { id: 'u1', role: 'user', content: '打个招呼' },
      { id: 'a-old', role: 'assistant', status: 'complete', content: '这是珍贵的旧已完成回答_KEEP_ME', tools: [], artifacts: [], sources: [] },
    )
    store.save(chat)

    let failOnce = true
    const origSave = store.save.bind(store)
    store.save = (target, opts) => {
      if (failOnce && !opts?.defer && target.messages.some(m => m.status === 'complete' && m.id !== 'a-old')) {
        failOnce = false
        throw Object.assign(new Error('ENOSPC: simulated disk full'), { code: 'ENOSPC' })
      }
      return origSave(target, opts)
    }

    globalThis.fetch = async () => new Response(
      'data: {"choices":[{"delta":{"content":"新的重生成回答。"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":8,"total_tokens":18}}\n\ndata: [DONE]\n\n',
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
    )

    const emptyData = { mentors: [], profiles: [], exams: [], reviews: [], sources: [], metadata: { colleges: [] } }
    const cfg = { baseUrl: 'https://mock.local/v1', apiKey: 'sk-test', model: 'mock-model', contextWindow: 32768, maxOutputTokens: 2048 }
    await assert.rejects(
      () => runAgent({
        chat,
        data: emptyData,
        config: cfg,
        store,
        replacesMessageId: 'a-old',
        emit() {},
        signal: new AbortController().signal,
      }),
      /ENOSPC/,
    )

    const persisted = store.get(created.id)
    assert.ok(
      persisted.messages.some(m => m.id === 'a-old' && m.content === '这是珍贵的旧已完成回答_KEEP_ME'),
      `终态落盘失败后必须保留旧已完成回答，实际消息：${JSON.stringify(persisted.messages.map(m => ({ id: m.id, status: m.status, content: m.content })))}`,
    )

    // 2) GPT P1-01: 启动恢复遇到瞬态 EBUSY 不得把健康对话永久 markCorrupt
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-r6-ebusy-'))
    try {
      const s2 = createStore(dir2)
      const c2 = s2.create()
      const raw2 = s2.get(c2.id)
      raw2.messages.push(
        { id: 'u2', role: 'user', content: '你好' },
        { id: 'a2', role: 'assistant', status: 'running', content: '生成中' },
      )
      s2.save(raw2)
      s2.flush()

      const chatFile = path.join(dir2, 'chats', `${c2.id}.json`)
      const origReadFileSync = fs.readFileSync
      let injectedBusy = false
      fs.readFileSync = (filePath, ...rest) => {
        if (!injectedBusy && String(filePath) === chatFile) {
          injectedBusy = true
          throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })
        }
        return origReadFileSync.call(fs, filePath, ...rest)
      }
      try {
        createApplication({ data: emptyData, store: createStore(dir2) })
        await new Promise(resolve => setImmediate(resolve))
      } finally {
        fs.readFileSync = origReadFileSync
      }
      assert.equal(injectedBusy, true)
      const s2After = createStore(dir2)
      assert.ok(s2After.list().some(item => item.id === c2.id), '瞬态 EBUSY 后健康对话仍必须出现在列表中')
      assert.ok(s2After.get(c2.id), '瞬态 EBUSY 后健康对话仍必须可读')
    } finally {
      fs.rmSync(dir2, { recursive: true, force: true })
    }

    // 3) GPT P1-02 & Gemini P1-6: 工作台写盘失败必须回滚内存状态，且过期/锁定 mentor key 不崩溃
    const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-r6-wb-'))
    try {
      const s3 = createStore(dir3)
      const sampleData = {
        mentors: [
          { mentor_id: 'm1', name: '甲老师', college: '网络空间安全学院', rating: 5, source_ids: [] },
          { mentor_id: 'm2', name: '乙老师', college: '计算机学院', rating: 4, source_ids: [] },
        ],
        profiles: [],
        exams: [],
        reviews: [],
        sources: [],
        metadata: { colleges: ['网络空间安全学院', '计算机学院'], year: 2026 },
      }
      const wb = createWorkbench({ data: sampleData, store: s3 })
      wb.execute({ action: 'save', mentors: [{ name: '甲老师' }, { name: '乙老师' }] })
      assert.equal(wb.snapshot().items.length, 2)

      // 注入一次 workbench 写盘失败
      const origWrite = s3.write.bind(s3)
      let failWbOnce = true
      s3.write = (name, val) => {
        if (name === 'workbench' && failWbOnce) {
          failWbOnce = false
          throw Object.assign(new Error('EACCES: simulated write failure'), { code: 'EACCES' })
        }
        return origWrite(name, val)
      }
      assert.throws(() => wb.execute({ action: 'remove', mentors: [{ name: '甲老师' }, { name: '乙老师' }] }), /EACCES/)
      assert.equal(wb.snapshot().items.length, 2, '写盘失败后内存中的候选库必须完整回滚')

      // 后续无关操作不得把失败的删除提交到磁盘
      wb.execute({ action: 'compare', mentors: [{ name: '甲老师' }, { name: '乙老师' }] })
      const wbReloaded = createWorkbench({ data: sampleData, store: createStore(dir3) })
      assert.equal(wbReloaded.snapshot().items.length, 2, '后续对比修改不得将已失败的删除写入磁盘')

      // 过期/锁定 mentor key（空数据集）在 analyze / read / addSnapshot / report 均不得抛 TypeError
      const stubRuntime = { acceptInput: () => ({ ref: 't1', columns: [], rows: [], total: 0, returned: 0 }) }
      const lockedWb = createWorkbench({ data: { ...emptyData, metadata: { colleges: [] } }, store: createStore(dir3) })
      assert.doesNotThrow(() => lockedWb.analyze([]))
      assert.doesNotThrow(() => lockedWb.execute({ action: 'read' }, stubRuntime))
      assert.doesNotThrow(() => lockedWb.execute({ action: 'analyze' }, stubRuntime))
      assert.throws(() => lockedWb.addSnapshot('空对比'), /请先选择导师/)
      assert.throws(() => lockedWb.report({ scope: 'comparison' }), /请先选择导师|还没有/)
    } finally {
      fs.rmSync(dir3, { recursive: true, force: true })
    }

    // 4) GPT P2-01 & Gemini P1-8: 延迟保存的对话 A 元数据不提前泄露给对话 B 的同步保存，且搜索日志达阈值自动压缩
    const dir4 = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-r6-store-'))
    try {
      const s4 = createStore(dir4)
      const a = s4.create()
      const b = s4.create()
      const chatA = s4.get(a.id)
      const chatB = s4.get(b.id)
      chatA.title = '未落盘的新标题_DEFERRED'
      s4.save(chatA, { defer: true })
      chatB.title = '同步落盘标题_B'
      s4.save(chatB)

      const rawIndex = JSON.parse(fs.readFileSync(path.join(dir4, 'chats-index.json'), 'utf8'))
      const entryA = rawIndex.find(item => item.id === a.id)
      assert.notEqual(entryA.title, '未落盘的新标题_DEFERRED', '延迟保存的 chat A 未落盘前不得通过 chat B 同步保存写入 chats-index.json')

      s4.flush()
      const rawIndexFlushed = JSON.parse(fs.readFileSync(path.join(dir4, 'chats-index.json'), 'utf8'))
      assert.equal(rawIndexFlushed.find(item => item.id === a.id).title, '未落盘的新标题_DEFERRED')

      // 制造超过 512KB 的 chats-search.ndjson 并验证重启初始化自动压缩（无需打开侧栏搜索）
      const journalPath = path.join(dir4, 'chats-search.ndjson')
      const paddingLine = JSON.stringify({ id: a.id, text: '检索日志膨胀测试'.repeat(300) }) + '\n'
      fs.writeFileSync(journalPath, paddingLine.repeat(260), 'utf8')
      assert.ok(fs.statSync(journalPath).size > 512 * 1024)
      createStore(dir4)
      assert.ok(!fs.existsSync(journalPath) || fs.statSync(journalPath).size === 0, '重启后超大 chats-search.ndjson 必须自动压缩归档')
      assert.ok(fs.existsSync(path.join(dir4, 'chats-search.json')))
    } finally {
      fs.rmSync(dir4, { recursive: true, force: true })
    }
  } finally {
    globalThis.fetch = origFetch
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Round 6: 导出 scope/from/fields/include_notes/中断状态一致，流式表格线性无闪变', async () => {
  const sampleData = {
    mentors: [
      { mentor_id: 'm1', name: '甲老师', college: '网络空间安全学院', rating: 5, management: '弹性管理', research_areas: '系统安全', source_ids: [] },
      { mentor_id: 'm2', name: '乙老师', college: '计算机学院', rating: 4, management: '周会打卡', research_areas: '分布式', source_ids: [] },
      { mentor_id: 'm3', name: '丙老师', college: '人工智能学院', rating: 5, management: '自由科研', research_areas: '大模型', source_ids: [] },
    ],
    profiles: [],
    exams: [],
    reviews: [],
    sources: [],
    metadata: { colleges: ['网络空间安全学院', '计算机学院', '人工智能学院'], year: 2026 },
  }
  const savedItems = [
    { key: 'm1', name: '甲老师', college: '网络空间安全学院', bucket: 'primary', status: 'priority', note: '绝密个人备注_ALPHA' },
    { key: 'm2', name: '乙老师', college: '计算机学院', bucket: 'backup', status: 'contacted', note: '绝密个人备注_BETA' },
  ]
  const svc = createExportService({
    getData: () => sampleData,
    getWorkbench: () => ({
      detail: (key) => sampleData.mentors.find(m => m.mentor_id === key),
      snapshot: () => ({ items: savedItems, comparison: savedItems, fields: ['rating', 'management'] }),
    }),
    getProfile: () => null,
  })
  const runtime = {
    tables: {
      t1: {
        columns: [
          { key: 'name', label: '导师' },
          { key: 'college', label: '学院' },
          { key: 'rating', label: '评分' },
          { key: 'personal_note', label: '个人备注' },
          { key: 'contact_status', label: '联系状态' },
        ],
        rows: [
          { name: '丙老师', college: '人工智能学院', rating: 5, personal_note: '引用表私密备注_GAMMA', contact_status: '重点联系' },
        ],
      },
    },
  }

  // 1) GPT P1-05 & Gemini P1-5: scope: 'library' + from: 't1' 必须按显式引用导出丙老师并保留 fields，preset: 'library' 同样遵守 fields
  const fromPayload = buildWorkspaceReportExportPayload({ action: 'report', format: 'txt', scope: 'library', from: 't1', fields: ['rating'], include_notes: false }, { forTool: true })
  assert.equal(fromPayload.kind, 'mentors')
  assert.deepEqual(fromPayload.fields, ['rating'])
  const fromRes = await svc.resolveExport(fromPayload, runtime)
  assert.ok(String(fromRes.body).includes('丙老师'), 'from 引用导出应包含丙老师')
  assert.ok(!String(fromRes.body).includes('甲老师'), 'from 引用导出不应退化为整库导出甲老师')
  assert.ok(!String(fromRes.body).includes('自由科研'), '显式指定 fields:[rating] 不应泄漏未请求的字段')

  const presetLibRes = await svc.resolveExport({ kind: 'preset', preset: 'library', format: 'md', fields: ['rating'], include_notes: false }, runtime)
  assert.ok(String(presetLibRes.body).includes('甲老师'))
  assert.ok(!String(presetLibRes.body).includes('弹性管理'), 'preset: library 必须转发并遵守 fields 列筛选')
  assert.ok(!String(presetLibRes.body).includes('绝密个人备注_ALPHA'))

  // 2) GPT P1-06: from / artifact 路径在 include_notes: false 时必须剥离 personal_note 与 contact_status
  const refNoNotes = await svc.resolveExport({ format: 'txt', from: 't1', include_notes: false }, runtime)
  assert.ok(!String(refNoNotes.body).includes('引用表私密备注_GAMMA'), 'from 导出 include_notes=false 必须剔除 personal_note')
  assert.ok(!String(refNoNotes.body).includes('重点联系'), 'from 导出 include_notes=false 必须剔除 contact_status')
  assert.ok(String(refNoNotes.body).includes('丙老师'))

  // 3) GPT P1-07: 所有 5 种导出格式均须标明已中断/失败的助手回答状态
  const interruptedChat = buildChatDocument({
    chat: {
      title: '中断对话导出测试',
      messages: [
        { role: 'user', content: '帮我分析导师' },
        { role: 'assistant', status: 'canceled', content: '这是只生成了一半的结论内容。' },
      ],
    },
  })
  for (const fmt of ['md', 'txt', 'html']) {
    const out = await exportDocument(interruptedChat, fmt)
    assert.match(String(out.body), /已停止|中断前/, `${fmt} 格式必须标明中断回答状态`)
  }
  const docxOut = await exportDocument(interruptedChat, 'docx')
  const docxXml = await (await JSZip.loadAsync(docxOut.body)).file('word/document.xml').async('string')
  assert.match(docxXml, /已停止|中断前/, 'Word 格式必须标明中断回答状态')
  const xlsxOut = await exportDocument(interruptedChat, 'xlsx')
  const xlsxZip = await JSZip.loadAsync(xlsxOut.body)
  const xlsxXmls = await Promise.all(
    Object.keys(xlsxZip.files).filter(k => k.endsWith('.xml')).map(k => xlsxZip.file(k).async('string')),
  )
  assert.match(xlsxXmls.join('\n'), /已停止|中断前/, 'Excel 格式必须标明中断回答状态')

  // 4) Consensus P1-8/P1-1: 无前导竖线表格不闪现原始表头/分隔行，存在重复 artifact 时不泄漏，且支持 1 连字符 |:-|:-|
  const unpipedProseFrames = []
  const sUnpiped = createAnswerStream((_t, c) => unpipedProseFrames.push(c), '', [rankingArtifact])
  const dupUnpiped = '核心结论如下。\n\n导师 | 学院\n---|---\n甲老师 | 网络空间安全学院\n乙老师 | 计算机学院\n\n祝你顺利。'
  for (const ch of dupUnpiped) sUnpiped.write(ch)
  sUnpiped.finish()
  assert.ok(unpipedProseFrames.every(f => !f.includes('导师 | 学院') && !f.includes('---')), `重复无前导竖线表格不得闪现或泄漏：${JSON.stringify(unpipedProseFrames)}`)
  assert.ok(unpipedProseFrames.at(-1).includes('核心结论如下') && unpipedProseFrames.at(-1).includes('祝你顺利'))

  const shortDivFrames = []
  const sShortDiv = createAnswerStream((_t, c) => shortDivFrames.push(c))
  const shortDivTable = '| 导师 | 学院 |\n|:-|:-|\n| 甲老师 | 网安 |\n| 乙老师 | 计院 |\n'
  for (const ch of shortDivTable) sShortDiv.write(ch)
  assert.ok(shortDivFrames.length >= 2, `单连字符分隔行 |:-|:-| 应在 finish 前逐行流式输出，实际 ${shortDivFrames.length} 次`)
  sShortDiv.finish()

  // 5) Consensus P1-2 / P2-02: nextStreamPrefix 保护斜体、80字长加粗与 150字长链接不闪现原始符号
  const italicText = '*首选方向是计算机视觉*，其次关注系统安全。'
  let ic = ''
  for (let i = 0; i < 30 && ic !== italicText; i++) {
    ic = nextStreamPrefix(italicText, ic.length)
    assert.ok(!/^\*[^*]+$/.test(ic), `斜体不应在未闭合时暴露单个 *：${JSON.stringify(ic)}`)
  }
  assert.equal(ic, italicText)

  const longBold = `**${'超长重点导师推荐说明与培养政策解读'.repeat(5)}**，后续补充。`
  const lbFrame = nextStreamPrefix(longBold, 0)
  assert.ok(lbFrame.startsWith('**') && (lbFrame.match(/\*\*/g) || []).length % 2 === 0, `80字长加粗不得半截暴露 **：${JSON.stringify(lbFrame)}`)

  const longLink = `[点击查看北京邮电大学网络空间安全学院导师详情页面](https://teacher.bupt.edu.cn/very/long/path/${'segment/'.repeat(16)}index.html) 了解详情。`
  const llFrame = nextStreamPrefix(longLink, 0)
  assert.ok(!llFrame.includes('[点击') || llFrame.includes('index.html)'), `150字长链接不得半截暴露 [label](url：${JSON.stringify(llFrame)}`)

  // 6) Consensus P1-10: 400 行连续表格的服务端流式交付 + 客户端增量解析均为线性低耗时
  const header400 = '| 序号 | 导师 | 学院 | 方向 | 评分 | 补助 | 备注 |\n| --- | --- | --- | --- | --- | --- | --- |\n'
  const rows400 = Array.from({ length: 400 }, (_, i) => `| ${i + 1} | 导师${i + 1} | 网络空间安全学院 | 方向${i % 7} | 4.8 | 2000元 | 正常说明${i} |\n`)
  const tSrv0 = performance.now()
  let srvOut = ''
  const s400 = createAnswerStream((_t, c) => { srvOut = c })
  s400.write(header400)
  for (const r of rows400) {
    for (let k = 0; k < r.length; k += Math.ceil(r.length / 4)) {
      s400.write(r.slice(k, k + Math.ceil(r.length / 4)))
    }
  }
  s400.finish()
  const srvElapsed = performance.now() - tSrv0
  assert.ok(srvOut.includes('导师400'))
  assert.ok(srvElapsed < 150, `400 行表格服务端流式交付应保持线性 (<150ms)，实际 ${srvElapsed.toFixed(1)}ms`)

  const tCli0 = performance.now()
  let cache = null
  let acc = header400.trimEnd()
  for (let i = 0; i < 400; i += 1) {
    acc += '\n' + rows400[i].trimEnd()
    cache = updateIncrementalGfmTable(cache, acc)
  }
  const cliElapsed = performance.now() - tCli0
  assert.equal(cache.rows.length, 400)
  assert.equal(cache.columns[0].type, 'number')
  assert.equal(cache.rows[399].col1, '导师400')
  assert.ok(cliElapsed < 150, `400 行表格客户端增量解析 400 帧总耗时应 <150ms，实际 ${cliElapsed.toFixed(1)}ms`)
  const splitBlocks = splitMarkdownBlocks(`前言。\n${acc}\n后记。`)
  assert.equal(splitBlocks.length, 3)
  assert.equal(splitBlocks[1].type, 'table')
})

test('Round 7: 锁瞬态 EBUSY 不偷锁、重生成部分提交不脑裂、失败移入回收站不污染缓存与配置回滚', async () => {
  // 1) GPT P0-01: Two consecutive EBUSY lock reads must NEVER steal an active writer's lock
  const lockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-r7-lock-'))
  let writerA
  try {
    writerA = createStore(lockDir, { lock: true })
    const lockFile = path.join(lockDir, 'polaris.lock')
    const past = new Date(Date.now() - 5000)
    fs.utimesSync(lockFile, past, past)
    const origRead = fs.readFileSync
    let ebusyCount = 0
    fs.readFileSync = (p, ...args) => {
      if (String(p) === lockFile && ebusyCount < 3) {
        ebusyCount += 1
        const err = new Error('EBUSY: resource busy')
        err.code = 'EBUSY'
        throw err
      }
      return origRead.call(fs, p, ...args)
    }
    try {
      assert.throws(() => createStore(lockDir, { lock: true }), err => err?.code === 'DATA_DIR_LOCKED' || /已被另一个北极星|占用/.test(err?.message || ''))
      assert.ok(fs.existsSync(lockFile), '活跃锁文件绝不可被瞬态 EBUSY 误删')
    } finally {
      fs.readFileSync = origRead
    }
  } finally {
    writerA?.release?.()
    fs.rmSync(lockDir, { recursive: true, force: true })
  }

  // 2) GPT P0-02 + P1-02: Partial-commit regeneration keeps memory aligned with disk, and failed remove() keeps cache clean
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-r7-store-'))
  const store = createStore(storeDir)
  try {
    const created = store.create('部分提交测试')
    const chat = store.get(created.id)
    chat.messages.push(
      { id: 'u1', role: 'user', content: '查付俊松', createdAt: new Date().toISOString() },
      { id: 'a-old', role: 'assistant', status: 'complete', content: '旧回答内容', createdAt: new Date().toISOString(), tools: [], artifacts: [], sources: [] },
    )
    chat.modelMessages.push({ role: 'user', content: '查付俊松' }, { role: 'assistant', content: '旧回答内容' })
    store.save(chat)

    // Inject ENOSPC on chats-index.json AFTER chats/<id>.json rename commits
    const origWrite = fs.writeFileSync
    let failIndex = true
    const origRename = fs.renameSync
    fs.renameSync = (src, dst) => {
      if (failIndex && String(dst).endsWith('chats-index.json')) {
        const err = new Error('ENOSPC: no space left on device')
        err.code = 'ENOSPC'
        throw err
      }
      return origRename.call(fs, src, dst)
    }
    try {
      chat.messages.push({ id: 'a-new', role: 'assistant', status: 'complete', content: '新回答', createdAt: new Date().toISOString(), tools: [], artifacts: [], sources: [] })
      let caught = null
      try {
        store.save(chat)
      } catch (e) {
        caught = e
      }
      assert.ok(caught, '索引写入失败应抛出错误')
      assert.equal(caught.chatFileCommitted, true, 'chats/<id>.json 已提交时必须标记 chatFileCommitted')
    } finally {
      failIndex = false
      fs.renameSync = origRename
      fs.writeFileSync = origWrite
    }

    // GPT P1-02: Failed remove() must NOT mutate cached chat.deletedAt
    const c2 = store.create('防缓存污染')
    const origRename2 = fs.renameSync
    fs.renameSync = (src, dst) => {
      if (String(dst).includes(c2.id)) {
        const err = new Error('EACCES: permission denied')
        err.code = 'EACCES'
        throw err
      }
      return origRename2.call(fs, src, dst)
    }
    try {
      assert.throws(() => store.remove(c2.id), /EACCES|permission denied/)
    } finally {
      fs.renameSync = origRename2
    }
    const afterFailedDelete = store.get(c2.id)
    assert.ok(afterFailedDelete)
    assert.equal(afterFailedDelete.deletedAt, undefined, '失败的移入回收站不得污染内存对象 deletedAt')
    afterFailedDelete.title = '重命名后仍存活'
    store.save(afterFailedDelete)
    assert.ok(store.get(c2.id), '后续重命名不应把失败删除的对话静默移入回收站')

    // GPT P1-05: Config selectModel rolls back on store write failure
    const cfgStore = {
      data: { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', model: 'm-a', models: [{ id: 'm-a' }, { id: 'm-b' }], source: 'ui' },
      read: () => cfgStore.data,
      write: () => { throw new Error('ENOSPC') },
    }
    const cfg = createConfig(cfgStore)
    assert.equal(cfg.publicConfig().model, 'm-a')
    assert.throws(() => cfg.selectModel('m-b'), /ENOSPC/)
    assert.equal(cfg.publicConfig().model, 'm-a', '配置持久化失败时内存模型必须回滚')
  } finally {
    store.release?.()
    fs.rmSync(storeDir, { recursive: true, force: true })
  }
})

test('Round 7: 工作台过期 key 分页不死循环、复合操作原子回滚、空文本规则拦截与导出一致性', async () => {
  const data = loadData()
  const wbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-r7-wb-'))
  const wbStore = createStore(wbDir)
  try {
    const first = data.mentors.find(m => m.name === '付俊松') || data.mentors[0]
    const second = data.mentors.find(m => m.mentor_id !== first.mentor_id && m.rating != null) || data.mentors[1]
    const tmpWb = createWorkbench({ store: wbStore, data })
    tmpWb.addItems([{ name: first.name, college: first.college }])
    const validKey = tmpWb.snapshot().items[0].key
    const secondKey = `${second.college}:${second.name}`
    // Seed workbench with 1 stale key followed by 1 valid key
    wbStore.write('workbench', {
      items: [
        { key: '已下线学院:不存在导师', note: '', status: 'considering', addedAt: '2026-01-02T00:00:00.000Z' },
        { key: validKey, note: '重点跟进', status: 'priority', addedAt: '2026-01-01T00:00:00.000Z' },
      ],
      comparison: ['已下线学院:不存在导师', validKey],
      goal: '培养体验',
      fields: ['rating', 'management'],
      lists: [],
      snapshots: [],
      templates: [{ id: 'tpl-1', name: '旧模板', fields: ['rating'], goal: '培养体验' }],
      views: [],
    })
    const wb = createWorkbench({ store: wbStore, data })
    const stubRuntime = { tables: {}, acceptInput: tbl => { stubRuntime.tables.t_wb = tbl; return 't_wb' } }

    // GPT P1-03: read with offset:0, limit:1 returns 1 valid row and next_offset:null (no infinite loop)
    const page1 = wb.execute({ action: 'read', offset: 0, limit: 1 }, stubRuntime)
    assert.equal(page1.total, 1)
    assert.equal(page1.returned, 1)
    assert.equal(page1.next_offset, null)
    assert.equal(page1.rows[0].name, first.name)

    // Gemini P1 #1 / GPT P1-03: restore template with stale comparison key does not throw TypeError
    const restored = wb.execute({ action: 'restore', saved_type: 'template', saved_id: 'tpl-1' }, stubRuntime)
    assert.equal(restored.comparison_count, 1)
    assert.equal(restored.selected.length, 1)
    assert.equal(restored.selected[0].name, first.name)

    // GPT P1-04: compound save + invalid 81-char list_name must roll back atomically without saving second mentor
    assert.throws(
      () => wb.execute({ action: 'save', mentors: [{ name: second.name, college: second.college }], list_name: '超'.repeat(81) }, stubRuntime),
      /名称需为1–80字/,
    )
    assert.ok(!wb.snapshot().items.some(i => i.key === secondKey), '复合 save+list_name 失败时绝不可半提交保存导师')

    // GPT P2-03: blank text filter rule is rejected while is_null remains valid
    assert.throws(() => wb.analyze([{ field: 'personal_directions', op: 'contains', value: '   ' }]), /不能为空|非空/)
    assert.doesNotThrow(() => wb.analyze([{ field: 'personal_directions', op: 'is_null' }]))

    // Export consistency checks (GPT P1-09, P1-10, P1-11 + Gemini P1 #2, #3, #6)
    const exp = createExportService({ store: wbStore, getData: () => data, getWorkbench: () => wb })
    wb.addItems([{ name: second.name, college: second.college }])
    const refRuntime = {
      tables: {
        t1: {
          columns: [{ key: 'name', label: '导师', type: 'string' }, { key: 'college', label: '学院', type: 'string' }, { key: 'rating', label: '评分', type: 'number' }],
          rows: [{ name: first.name, college: first.college, rating: first.rating }],
        },
      },
    }

    // Explicit `from` or `mentors` overrides `scope: 'library'`
    const expScopeFrom = await exp.resolveExport({ scope: 'library', from: 't1', format: 'md' }, refRuntime)
    assert.equal(expScopeFrom.count, 1)
    const expScopeMentors = await exp.resolveExport({ scope: 'library', mentors: [{ name: first.name, college: first.college }], format: 'md' }, refRuntime)
    assert.equal(expScopeMentors.count, 1)

    // Empty explicit selectors and unresolved explicit selectors fail loudly
    await assert.rejects(() => exp.resolveExport({ kind: 'mentors', keys: [], format: 'md' }), /至少指定 1 位导师/)
    await assert.rejects(() => exp.resolveExport({ kind: 'mentors', mentors: [{ name: '查无此人甲乙丙' }], format: 'md' }), /未找到指定导师/)

    // Homophone selector (傅俊松 -> 付俊松) works in resolveExport
    const expHomophone = await exp.resolveExport({ kind: 'dossier', mentors: [{ name: '傅俊松', college: '网络空间安全学院' }], format: 'md' })
    assert.ok(String(expHomophone.body).includes('付俊松'))

    // Gemini P1 #2: Custom public fields outside 27-col whitelist retain real values & numeric types
    const scoredMentor = data.mentors.find(m => Number.isFinite(m.score_first_max) || Number.isFinite(m.stipend_monthly_min)) || first
    const customFieldDoc = buildFromMentors({
      rows: [{ ...scoredMentor, score_first_max: 392, stipend_monthly_min: 1500, contact_email: 'prof@bupt.edu.cn' }],
      fields: ['rating', 'score_first_max', 'stipend_monthly_min', 'contact_email'],
    })
    assert.equal(customFieldDoc.tables[0].rows[0].score_first_max, 392)
    assert.equal(customFieldDoc.tables[0].rows[0].stipend_monthly_min, 1500)
    assert.equal(customFieldDoc.tables[0].rows[0].contact_email, 'prof@bupt.edu.cn')
    assert.equal(customFieldDoc.tables[0].columns.find(c => c.key === 'score_first_max')?.type, 'number')

    // Gemini P1 #3: comparison via `from` ref hydrates sources (`资料来源`) and notes
    const cmpFrom = await exp.resolveExport({ kind: 'comparison', from: 't1', format: 'md' }, refRuntime)
    const cmpMd = String(cmpFrom.body)
    assert.ok(cmpMd.includes('资料来源') || cmpMd.includes('重点跟进'), 'comparison from 导出应包含水合后的来源或备注')

    // GPT P1-10: Chat export preserves empty canceled turn, numbers user questions accurately,
    // finds nearest preceding user turn for single-response export, and honors include_notes:false
    const chatDocFull = buildChatDocument({
      includeNotes: false,
      chat: {
        title: '中断测试对话',
        messages: [
          { id: 'u1', role: 'user', content: '第一个问题' },
          {
            id: 'a1',
            role: 'assistant',
            status: 'complete',
            content: '原始完成回答',
            artifacts: [{
              id: 'art1',
              type: 'table',
              title: '附表',
              columns: [
                { key: 'name', label: '导师', type: 'string' },
                { key: 'personal_note', label: '我的备注', type: 'string' },
                { key: 'contact_status', label: '我的联系进度', type: 'string' },
              ],
              rows: [{ name: '甲老师', personal_note: '绝密私备注', contact_status: '重点联系' }],
            }],
          },
          { id: 'a2', role: 'assistant', status: 'canceled', content: '' },
          { id: 'u2', role: 'user', content: '第二个问题' },
          { id: 'a3', role: 'assistant', status: 'complete', content: '第二轮回答' },
        ],
      },
    })
    const headings = chatDocFull.sections.map(s => s.heading)
    assert.ok(headings.includes('提问 #1') && headings.includes('提问 #2'), `提问编号应按实际用户提问递增：${JSON.stringify(headings)}`)
    assert.equal(headings.filter(h => h === '提问 #1').length, 1)
    assert.ok(JSON.stringify(chatDocFull).includes('已停止'), '空正文已停止回复不可被整条丢弃')
    assert.ok(!JSON.stringify(chatDocFull).includes('绝密私备注'), 'includeNotes:false 时应剥离对话附表里的私备注列')

    const singleCanceled = buildChatDocument({
      messageId: 'a2',
      chat: {
        title: '单条中断重生成导出',
        messages: [
          { id: 'u1', role: 'user', content: '原始用户问题' },
          { id: 'a1', role: 'assistant', status: 'complete', content: '旧回答' },
          { id: 'a2', role: 'assistant', status: 'canceled', content: '' },
        ],
      },
    })
    assert.ok(JSON.stringify(singleCanceled).includes('原始用户问题'), '单条导出中断重生成回复时应追溯最近的前置用户提问')

    // GPT P1-11: Wide Markdown table continuation repeats 导师 & 学院 even with positional col_0..col_7 keys
    const wideChunks = splitWideTable({
      title: '多维度对比',
      columns: [
        { key: 'col_0', label: '评分' },
        { key: 'col_1', label: '名额' },
        { key: 'col_2', label: '导师' },
        { key: 'col_3', label: '学院' },
        { key: 'col_4', label: '管理' },
        { key: 'col_5', label: '实习' },
        { key: 'col_6', label: '毕业' },
        { key: 'col_7', label: '补助' },
      ],
      rows: [{ col_0: 5, col_1: 3, col_2: '甲老师', col_3: '网安院', col_4: '不打卡', col_5: '允许', col_6: '正常', col_7: '2000' }],
    }, { maxCols: 5 })
    assert.ok(wideChunks.length >= 2)
    assert.deepEqual(wideChunks[1].columns.slice(0, 2).map(c => c.label), ['导师', '学院'])
  } finally {
    wbStore.release?.()
    fs.rmSync(wbDir, { recursive: true, force: true })
  }
})

test('Round 7: 流式链接零闪现无卡顿、混合竖线与单列表格跨分片一致、表后单换行不阻塞、400行长CJK线性耗时', () => {
  // 1) GPT P1-05: Markdown link never flashes [官网] and prose after link streams before finish()
  const linkFrames = []
  const linkStream = createAnswerStream((_t, c) => linkFrames.push(c))
  const linkSentence = '优先查看[官网](https://example.org/abc)了解更多信息'
  for (const ch of linkSentence) linkStream.write(ch)
  assert.ok(linkFrames.every(f => !/\[官网\](?!\()/.test(f)), `不得闪现裸 [官网]：${JSON.stringify(linkFrames)}`)
  assert.ok(linkFrames.some(f => f.includes('[官网](https://example.org/abc)') && f.includes('了解')), `完整链接与后续正文应在 finish 前持续流式输出：${JSON.stringify(linkFrames)}`)
  linkStream.finish()
  assert.equal(linkFrames.at(-1), linkSentence)

  // 2) GPT P1-06: Mixed piped/unpiped rows yield identical 3-row table in single-chunk vs char-by-char
  const mixedInput = '|导师|学院|\n|-|-\n|甲|软院|\n乙 | 计院\n丙 | 信院'
  let outSingle = ''
  const sSingle = createAnswerStream((_t, c) => { outSingle = c })
  sSingle.write(mixedInput)
  sSingle.finish()
  let outChar = ''
  const sChar = createAnswerStream((_t, c) => { outChar = c })
  for (const ch of mixedInput) sChar.write(ch)
  sChar.finish()
  assert.equal(outChar, outSingle, '混合竖线表格在单块与逐字交付下必须完全一致')
  const blocksChar = splitMarkdownBlocks(outChar)
  assert.equal(blocksChar.length, 1)
  assert.equal(blocksChar[0].type, 'table')
  const parsedMixed = updateIncrementalGfmTable(null, blocksChar[0].text)
  assert.equal(parsedMixed.rows.length, 3)

  // 3) GPT P1-06: Single-column GFM table streams rows before finish()
  const singleColFrames = []
  const sOneCol = createAnswerStream((_t, c) => singleColFrames.push(c))
  const oneColInput = '| 导师 |\n|---|\n| 甲 |\n| 乙 |\n'
  for (const ch of oneColInput) sOneCol.write(ch)
  assert.ok(singleColFrames.length >= 2, `单列表格应在 finish 前逐行输出，实际 ${singleColFrames.length} 次`)
  sOneCol.finish()

  // 4) Gemini P1 #4: Post-table single-newline closing paragraph streams without stalling
  const postFrames = []
  const sPost = createAnswerStream((_t, c) => postFrames.push(c))
  sPost.write('| 导师 | 学院 |\n|---|---|\n| 甲老师 | 网安院 |\n')
  const beforeProse = postFrames.length
  const closing = '综合来看，以上导师在科研方向和培养风格上各有侧重，建议优先联系首位导师。'
  for (const ch of closing) sPost.write(ch)
  assert.ok(postFrames.length > beforeProse, `表后单换行结论段落应在 finish 前流式输出，不能卡死：before=${beforeProse}, after=${postFrames.length}`)
  sPost.finish()
  assert.ok(postFrames.at(-1).includes('首位导师'))

  // 5) Unpiped header stem with internal column never flashes or duplicates header
  const unpipedFrames = []
  const sUnpiped = createAnswerStream((_t, c) => unpipedFrames.push(c))
  for (const ch of '导师 | mentor_id | 学院\n---|---|---\n付俊松 | M-1 | 网安院\n') sUnpiped.write(ch)
  sUnpiped.finish()
  assert.ok(unpipedFrames.every(f => !f.includes('mentor_id') && !f.includes('M-1')))
  assert.equal((unpipedFrames.at(-1).match(/导师/g) || []).length, 1, `表头“导师”不得重复出现：${unpipedFrames.at(-1)}`)

  // 6) GPT P1-07: Worst-case 400 rows × 7 cols with 468-char uninterrupted CJK notes stays fast & linear
  const longNote = '该导师长期深耕网络空间安全与人工智能交叉方向学术氛围浓厚团队经费充足每周例会讨论前沿论文支持学生结合自身职业规划选择发表高水平学术论文或赴头部科技企业开展暑期工程实习'.repeat(6)
  assert.ok(longNote.length >= 468)
  const hdr = '| 序号 | 导师 | 学院 | 方向 | 评分 | 补助 | 备注 |'
  const div = '| --- | --- | --- | --- | --- | --- | --- |'
  let mdCache = null
  let tblCache = null
  let acc = `${hdr}\n${div}`
  const t0 = performance.now()
  const lateDurations = []
  for (let i = 0; i < 400; i += 1) {
    acc += `\n| ${i + 1} | 导师${i + 1} | 网安院 | 方向${i % 5} | 4.9 | 2000 | ${longNote}${i} |`
    const fStart = performance.now()
    mdCache = updateStreamingMarkdownBlocks(mdCache, acc, true)
    tblCache = updateIncrementalGfmTable(tblCache, mdCache.blocks[0].text)
    if (i >= 350) lateDurations.push(performance.now() - fStart)
  }
  const totalMs = performance.now() - t0
  lateDurations.sort((a, b) => a - b)
  const medianLateMs = lateDurations[Math.floor(lateDurations.length / 2)]
  assert.equal(tblCache.rows.length, 400)
  assert.ok(totalMs < 400, `400 行 468 字长 CJK 流式完整管线累计耗时应 <400ms（曾为 84,259ms），实际 ${totalMs.toFixed(1)}ms`)
  assert.ok(medianLateMs < 2, `末段单帧中位耗时应 <2ms，实际 ${medianLateMs.toFixed(3)}ms`)
  // Also verify single full publicText pass on the entire 200KB CJK table is fast (<30ms)
  const tPub = performance.now()
  const cleanedFull = publicText(acc)
  const pubMs = performance.now() - tPub
  assert.ok(cleanedFull.includes('导师400'))
  assert.ok(pubMs < 40, `200KB 长 CJK 完整 publicText 线性扫描应 <40ms，实际 ${pubMs.toFixed(1)}ms`)
})

test('导出文件名保留、deliveryMessages 导出上下文透传与 ?inline=1 内联预览回归测试', async () => {
  // 1) replaceFilenamesLinear stops at Chinese quotes 「」 and preserves generated export filenames
  assert.equal(
    publicText('已生成「internal_dump.xlsx」，可供参考。'),
    '已生成「资料来源」，可供参考。',
    '未授权内部文件名不得吞掉前面的「已生成「」前缀',
  )
  assert.equal(
    publicText('已为你生成「网安学院导师推荐名单.xlsx」和网安学院导师推荐名单.pdf，原文见 导师评价.md:L90。', {
      preserveFilenames: ['网安学院导师推荐名单.xlsx', '网安学院导师推荐名单.pdf'],
    }),
    '已为你生成「网安学院导师推荐名单.xlsx」和网安学院导师推荐名单.pdf，原文见 导师评价。',
  )

  // 2) publicMessage & publicTool automatically preserve generated assistant.files filenames
  const msg = publicMessage({
    id: 'm-exp',
    role: 'assistant',
    status: 'complete',
    content: '已为你生成「网安学院导师推荐名单.pdf」，双击下方卡片即可直接打开。',
    tools: [{ id: 't1', name: 'export_file', status: 'complete', summary: '已生成「网安学院导师推荐名单.pdf」可供下载。' }],
    files: [{ id: 'f1', name: '网安学院导师推荐名单.pdf', format: 'pdf', count: 5, url: '/api/exports/f1' }],
    artifacts: [],
    sources: [],
  }, { question: '导出一个PDF给我。' })
  assert.match(msg.content, /网安学院导师推荐名单\.pdf/)
  assert.doesNotMatch(msg.content, /资料来源」/)
  assert.match(msg.tools[0].summary, /网安学院导师推荐名单\.pdf/)
  assert.match(publicTool({ id: 't2', name: 'export_file', status: 'complete', summary: '已生成「测试.xlsx」' }, { preserveFilenames: ['测试.xlsx'] }).summary, /测试\.xlsx/)

  // 3) deliveryMessages includes export_file in operation_results AND generated_files, keeping approved_plan
  const msgs = deliveryMessages(
    { messages: [{ role: 'user', content: '导出一个PDF给我。' }], latestUserText: '导出一个PDF给我。' },
    {
      artifacts: [],
      tools: [{ name: 'export_file', args: { format: 'pdf', from: 't3' }, status: 'complete', summary: '已生成「网安学院导师推荐名单.pdf」可供下载。', result: { items: ['付俊松', '刘建毅'] } }],
      files: [{ id: 'f1', name: '网安学院导师推荐名单.pdf', format: 'pdf', count: 5, kind: 'mentors', title: '网安学院导师推荐名单', url: '/api/exports/f1' }],
    },
    '已生成「网安学院导师推荐名单.pdf」，包含 5 位推荐导师。',
    [],
    [],
  )
  assert.match(msgs[0].content, /generated_files/)
  assert.match(msgs[0].content, /严禁声称无法生成|严禁声称/)
  const userPayload = JSON.parse(msgs[1].content)
  assert.equal(userPayload.generated_files.length, 1)
  assert.equal(userPayload.generated_files[0].name, '网安学院导师推荐名单.pdf')
  assert.deepEqual(userPayload.generated_files[0].items_preview, ['付俊松', '刘建毅'])
  assert.equal(userPayload.operation_results[0].action, 'export_file')
  assert.match(userPayload.approved_plan, /网安学院导师推荐名单\.pdf/)

  // 4) createAnswerStream monotonically preserves exported filename across char-by-char chunks
  const frames = []
  const stream = createAnswerStream(
    (_delta, full) => frames.push(full),
    '',
    [],
    '导出一个PDF给我。',
    { preserveFilenames: ['网安学院导师推荐名单.pdf'] },
  )
  const expected = '已为你生成「网安学院导师推荐名单.pdf」（共 5 位导师），双击下方卡片即可直接打开。'
  for (const ch of expected) stream.write(ch)
  stream.finish()
  assert.equal(frames.at(-1), expected)
  for (let i = 1; i < frames.length; i += 1) {
    assert.ok(frames[i].startsWith(frames[i - 1]), `流式输出必须单调递增：${frames[i - 1]} -> ${frames[i]}`)
  }

  // 5) GET /api/exports/:id?inline=1 serves inline disposition (and text/plain for .md)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polaris-inline-export-'))
  try {
    const srv = await startServer({ store: createStore(dir), port: 0, registerSignals: false })
    try {
      const base = srv.address
      const mdRes = await fetch(`${base}/api/tools/export_file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format: 'md', kind: 'mentors', mentors: [{ name: '付俊松' }], name: '网安导师' }),
      })
      assert.equal(mdRes.status, 200)
      const { file } = await mdRes.json()
      const dlRes = await fetch(`${base}${file.url}`)
      assert.match(dlRes.headers.get('content-disposition') || '', /^attachment;/i)
      const inlineRes = await fetch(`${base}${file.url}?inline=1`)
      assert.equal(inlineRes.status, 200)
      assert.match(inlineRes.headers.get('content-disposition') || '', /^inline;/i)
      assert.match(inlineRes.headers.get('content-type') || '', /^text\/plain/i)
      assert.match(await inlineRes.text(), /付俊松/)
    } finally {
      await srv.close()
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// ---- Round 1 深度代码审核与验收修复回归测试 ----
const projectRootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('Excel 长单元格拆行续行使用单调游标，绝不被下一条记录覆写', async () => {
  const longNarrative = Array.from({ length: 45 }, (_, i) => `第${i + 1}段详细培养评价记录与实验说明内容。`).join('\n')
  const doc = {
    title: '长单元格续行测试',
    subtitle: '验证续行不丢失',
    generatedAt: '2026-12-16',
    tables: [
      {
        sheetName: '导师明细',
        title: '导师明细',
        columns: [
          { key: 'name', label: '导师', type: 'string' },
          { key: 'review', label: '评价详情', type: 'string' },
        ],
        rows: [
          { name: '导师甲', review: longNarrative },
          { name: '导师乙', review: '普通简短评价乙' },
          { name: '导师丙', review: '普通简短评价丙' },
        ],
      },
    ],
  }
  const buffer = await renderExcel(doc)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer)
  const ws = wb.getWorksheet('导师明细')
  assert.ok(ws, '应生成导师明细工作表')

  const rowValues = []
  ws.eachRow(row => {
    rowValues.push([String(row.getCell(1).value ?? ''), String(row.getCell(2).value ?? '')])
  })
  const idxJia = rowValues.findIndex(([c1]) => c1 === '导师甲')
  const idxCont = rowValues.findIndex(([c1]) => c1 === '（续）')
  const idxYi = rowValues.findIndex(([c1]) => c1 === '导师乙')
  const idxBing = rowValues.findIndex(([c1]) => c1 === '导师丙')
  assert.ok(idxJia >= 0 && idxCont > idxJia && idxYi > idxCont && idxBing > idxYi)
  const joinedJiaReview = rowValues.slice(idxJia, idxYi).map(([, c2]) => c2).join('')
  assert.match(joinedJiaReview, /第1段详细培养评价记录/)
  assert.match(joinedJiaReview, /第45段详细培养评价记录/)
  assert.equal(rowValues[idxYi][1], '普通简短评价乙')
  assert.equal(rowValues[idxBing][1], '普通简短评价丙')
})

test('Electron 主进程消除 loadMainWindowWithRetry 与 did-fail-load 竞态并修复 activate 判空', () => {
  const mainSrc = fs.readFileSync(path.join(projectRootDir, 'electron', 'main.mjs'), 'utf8')
  assert.match(mainSrc, /let initialLoading = false/)
  assert.match(mainSrc, /if \(!isMainFrame \|\| errorCode === -3 \|\| win\.isDestroyed\(\) \|\| initialLoading\) return/)
  assert.match(mainSrc, /win\.webContents\.on\('did-finish-load',[\s\S]*failReloads = 0/)
  assert.match(mainSrc, /win\.on\('closed',[\s\S]*clearFailReloadTimer\(\)/)
  assert.match(mainSrc, /app\.on\('activate',[\s\S]*\(!mainWindow \|\| mainWindow\.isDestroyed\(\)\)/)
})

test('agent.js best-effort 交付补 push assistant 且 deliver 不覆写末尾 tool 消息', () => {
  const agentSrc = fs.readFileSync(path.join(projectRootDir, 'server', 'agent.js'), 'utf8')
  assert.match(agentSrc, /if\(chat\.modelMessages\.at\(-1\)\?\.role==='assistant'\)chat\.modelMessages\[chat\.modelMessages\.length-1\]=reply\s*else chat\.modelMessages\.push\(reply\)/)
  assert.match(agentSrc, /chat\.modelMessages\.push\(\{role:'assistant',content:fallbackPlan\}\)\s*return await deliver\(fallbackPlan\)/)
})

test('SSE heartbeat 检查 writableEnded 且 provider 跳过偶发非 JSON SSE 帧', async () => {
  const indexSrc = fs.readFileSync(path.join(projectRootDir, 'server', 'index.mjs'), 'utf8')
  assert.match(indexSrc, /if \(!res\.destroyed && !res\.writableEnded\) res\.write\(': keep-alive\\n\\n'\)\s*else clearInterval\(heartbeat\)/)

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write('data: {not-valid-json\n\n')
    res.write('data: "scalar-ping"\n\n')
    res.write('data: {"choices":[{"delta":{"content":"正常输出"},"finish_reason":null}]}\n\n')
    res.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n')
    res.write('data: [DONE]\n\n')
    res.end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    const chunks = []
    const msg = await streamCompletion(
      { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'test-key', model: 'mock-model', reasoningEffort: 'off' },
      [{ role: 'user', content: 'hi' }],
      [],
      { onDelta: t => chunks.push(t) },
    )
    assert.equal(msg.content, '正常输出')
    assert.deepEqual(chunks, ['正常输出'])
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('renameWithRetryAsync 对瞬态 EPERM/EBUSY/EACCES 退避重试，非瞬态错误立即抛出', async () => {
  let attempts = 0
  const delays = []
  await renameWithRetryAsync('a.tmp', 'a.out', {
    rename: async () => {
      attempts += 1
      if (attempts === 1) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      if (attempts === 2) throw Object.assign(new Error('perm'), { code: 'EPERM' })
    },
    sleep: async ms => { delays.push(ms) },
    baseDelayMs: 5,
  })
  assert.equal(attempts, 3)
  assert.deepEqual(delays, [5, 10])

  await assert.rejects(
    () => renameWithRetryAsync('a.tmp', 'a.out', {
      rename: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) },
      sleep: async () => {},
    }),
    err => err.code === 'ENOENT',
  )
})

test('workbench reports/*.json 写入后按数量上限自动裁剪旧文件', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'polaris-report-prune-'))
  try {
    const data = loadData()
    const store = createStore(dir, { lock: false })
    const wb = createWorkbench({ store, data })
    const reportsDir = path.join(dir, 'reports')
    for (let i = 0; i < 125; i++) {
      const f = path.join(reportsDir, `old-${String(i).padStart(3, '0')}.json`)
      await fsp.writeFile(f, JSON.stringify({ id: `old-${i}` }))
      const t = new Date(Date.now() - (200 - i) * 1000)
      await fsp.utimes(f, t, t)
    }
    wb.execute({
      action: 'report',
      format: 'md',
      mentors: [{ name: '付俊松', college: '网络空间安全学院' }],
    })
    const remaining = (await fsp.readdir(reportsDir)).filter(name => name.endsWith('.json'))
    assert.ok(remaining.length <= 120, `reports 目录应裁剪到 ≤120 份，实际 ${remaining.length}`)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('检索漏斗单调递减、不重名，且已自动恢复的内部工具重试不暴露红叉错误', () => {
  const rawActivity = [
    { id: 'a1', kind: 'tool', label: '检索相关方向与导师 · 网安', status: 'complete', tool: 'search', count: 111, startedAt: '2026-12-16T00:00:00Z', finishedAt: '2026-12-16T00:00:01Z' },
    { id: 'a2', kind: 'tool', label: '查阅导师资料', status: 'complete', tool: 'query', dataset: 'mentors', count: 131, startedAt: '2026-12-16T00:00:01Z', finishedAt: '2026-12-16T00:00:02Z' },
    { id: 'a3', kind: 'tool', label: '筛选查询结果 · 付俊松', status: 'error', startedAt: '2026-12-16T00:00:02Z', finishedAt: '2026-12-16T00:00:03Z' },
    { id: 'a4', kind: 'tool', label: '筛选查询结果', status: 'complete', tool: 'query', count: 24, startedAt: '2026-12-16T00:00:03Z', finishedAt: '2026-12-16T00:00:04Z' },
    { id: 'a5', kind: 'tool', label: '筛选查询结果 · 复核', status: 'complete', tool: 'query', count: 8, startedAt: '2026-12-16T00:00:04Z', finishedAt: '2026-12-16T00:00:05Z' },
    { id: 'a6', kind: 'tool', label: '整理对比表', status: 'complete', tool: 'visualize', count: 5, startedAt: '2026-12-16T00:00:05Z', finishedAt: '2026-12-16T00:00:06Z' },
  ]
  const funnel = buildFunnel(rawActivity)
  assert.deepEqual(funnel.map(s => s.count), [111, 24, 8, 5])
  assert.deepEqual(funnel.map(s => s.label), ['相关方向', '条件筛选', '精细复核', '最终名单'])

  const cleaned = publicActivityList(rawActivity, { messageStatus: 'complete' })
  assert.ok(!cleaned.some(s => s.status === 'error'))
  assert.equal(cleaned.find(s => s.id === 'a2')?.count, undefined)

  const msg = publicMessage({
    id: 'm1',
    role: 'assistant',
    status: 'complete',
    content: '推荐完毕。',
    tools: [
      { id: 't1', name: 'query', status: 'error', summary: 'bad col' },
      { id: 't2', name: 'query', status: 'complete', summary: '8 / 8 条' },
    ],
    activity: rawActivity,
    artifacts: [],
    sources: [],
  })
  assert.ok(!msg.tools.some(t => t.status === 'error'))
  assert.deepEqual(msg.funnel.map(s => s.count), [111, 24, 8, 5])

  const failedMsg = publicMessage({
    id: 'm2',
    role: 'assistant',
    status: 'error',
    content: '',
    error: '模型请求失败',
    tools: [{ id: 't1', name: 'query', status: 'error', summary: '失败' }],
    activity: [{ id: 'a1', kind: 'tool', label: '筛选', status: 'error', startedAt: '2026-12-16T00:00:00Z' }],
    artifacts: [],
    sources: [],
  })
  assert.equal(failedMsg.activity[0].status, 'error')
  assert.equal(failedMsg.tools[0].status, 'error')
})

test('对话内文件导出后生成贴合导出场景的追问建议，不再推荐无关的“有类似的导师吗？”', () => {
  const xlsxFollowups = buildExportFollowUps([{ id: 'e1', name: '网安推荐.xlsx', format: 'xlsx', count: 5 }])
  assert.ok(xlsxFollowups.some(item => /PDF/.test(item.text)))
  assert.ok(xlsxFollowups.some(item => /候选库/.test(item.text)))
  assert.ok(xlsxFollowups.some(item => /套磁信/.test(item.text)))
  assert.ok(!xlsxFollowups.some(item => /有类似的导师吗/.test(item.text)))

  const pdfMsg = publicMessage({
    id: 'm-export',
    role: 'assistant',
    status: 'complete',
    content: '已为你生成「网安推荐.pdf」。',
    files: [{ id: 'f1', name: '网安推荐.pdf', format: 'pdf', count: 5, url: '/api/exports/f1' }],
    artifacts: [],
    sources: [],
  })
  assert.ok(Array.isArray(pdfMsg.followups) && pdfMsg.followups.length >= 3)
  assert.ok(pdfMsg.followups.some(item => /Excel/.test(item.text)))
  assert.ok(!pdfMsg.followups.some(item => /有类似的导师吗/.test(item.text)))
})

test('/api/insights 首屏 JSON 显著瘦身、/api/sources/:id 支持按导师筛选与友好文案、回收站支持永久删除与清空', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'polaris-http-r1-'))
  const data = loadData()
  const store = createStore(dir, { lock: false })
  const app = createApplication({ data, store })
  const server = http.createServer(app.handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    const rawFull = buildInsights(data)
    const rawBytes = Buffer.byteLength(JSON.stringify({ mentors: rawFull.mentors, count: rawFull.count }))
    const insightsRes = await fetch(`${base}/api/insights`)
    assert.equal(insightsRes.status, 200)
    const insightsText = await insightsRes.text()
    const slimBytes = Buffer.byteLength(insightsText)
    assert.ok(slimBytes < rawBytes * 0.55, `瘦身后体量应下降 ≥45%（raw=${rawBytes}, slim=${slimBytes}）`)
    const insightsBody = JSON.parse(insightsText)
    assert.equal(insightsBody.count, rawFull.count)
    const sample = insightsBody.mentors['网络空间安全学院:付俊松']
    assert.ok(sample && sample.name === '付俊松')
    assert.equal(sample.profile_evidence, undefined)
    assert.equal(sample.research_evidence, undefined)
    assert.equal(sample.training_evidence, undefined)
    assert.equal(sample.source_ids, undefined)
    assert.ok(rawFull.mentors['网络空间安全学院:付俊松'].profile_evidence !== undefined)

    const s1 = await (await fetch(`${base}/api/sources/S1`)).json()
    assert.equal(s1.truncated, true)
    assert.equal(s1.entries.length, 20)
    assert.doesNotMatch(s1.protection_notice, /Agent API|搬迁|抓取/)

    const fuRes = await (await fetch(`${base}/api/sources/S1?mentor=${encodeURIComponent('傅俊松')}`)).json()
    assert.equal(fuRes.truncated, false)
    assert.ok(fuRes.entries.length >= 1)
    assert.ok(fuRes.entries.some(e => e.title.includes('付俊松')))
    assert.equal(fuRes.filtered_by?.mentor, '傅俊松')

    const luRes = await (await fetch(`${base}/api/sources/S1?mentor=${encodeURIComponent('卢效峰')}`)).json()
    assert.equal(luRes.truncated, false)
    assert.ok(luRes.entries.length >= 1)
    assert.ok(luRes.entries.some(e => e.title.includes('芦效峰')))

    const c1 = await (await fetch(`${base}/api/chats`, { method: 'POST' })).json()
    const c2 = await (await fetch(`${base}/api/chats`, { method: 'POST' })).json()
    await fetch(`${base}/api/chats/${c1.id}`, { method: 'DELETE' })
    await fetch(`${base}/api/chats/${c2.id}`, { method: 'DELETE' })
    assert.equal((await (await fetch(`${base}/api/chats?deleted=1`)).json()).chats.length, 2)

    const permOne = await fetch(`${base}/api/chats/${c1.id}?permanent=1`, { method: 'DELETE' })
    assert.equal(permOne.status, 200)
    assert.equal((await permOne.json()).permanent, true)
    assert.equal((await (await fetch(`${base}/api/chats?deleted=1`)).json()).chats.length, 1)

    const emptyRes = await fetch(`${base}/api/chats?deleted=1`, { method: 'DELETE' })
    assert.equal(emptyRes.status, 200)
    assert.equal((await emptyRes.json()).cleared, 1)
    assert.equal((await (await fetch(`${base}/api/chats?deleted=1`)).json()).chats.length, 0)
  } finally {
    await app.cancelAll()
    await new Promise(resolve => server.close(resolve))
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('同音姓映射、互斥标签零冲突、雷达维度补全、博导不入警示区、大模型口径一致及多位实际带教', () => {
  const data = loadData()
  const { list, mentors } = buildInsights(data)

  assert.ok(nameVariants('卢效峰').includes('芦效峰'))
  assert.ok(nameVariants('傅俊松').includes('付俊松'))
  assert.ok(nameVariants('萧明').includes('肖明'))
  assert.ok(nameVariants('严明').includes('阎明'))
  assert.ok(nameVariants('代明').includes('戴明'))
  assert.ok(nameVariants('章明').includes('张明'))
  const luHits = filterMentors(list, { query: '卢效峰' })
  assert.ok(luHits.some(m => m.name === '芦效峰'))

  const exclusivePairs = [
    ['no_clock', 'clock'],
    ['internship_ok', 'no_internship'],
    ['personal', 'nominal'],
    ['clock', 'free_time'],
    ['high_pay', 'low_pay'],
  ]
  for (const m of list) {
    for (const [a, b] of exclusivePairs) {
      assert.ok(!(m.flags.some(f => f.id === a) && m.flags.some(f => f.id === b)), `${m.name}(${m.college}) 互斥标签冲突 ${a}+${b}`)
    }
    for (const f of m.flags) {
      if (f.id === 'doctoral') assert.equal(f.tone, 'qual', `${m.name} 可带博士不应归入 ${f.tone}`)
    }
    assert.doesNotMatch(String(m.watch_flags || ''), /可带博士/)
    assert.doesNotMatch(String(m.red_flags || ''), /可带博士/)
  }

  const liuLiang = mentors['计算机学院:刘亮']
  assert.ok(liuLiang)
  assert.ok(!(liuLiang.flags.some(f => f.id === 'clock') && liuLiang.flags.some(f => f.id === 'no_clock')))

  for (const key of ['网络空间安全学院:芦效峰', '计算机学院:傅慧源']) {
    const m = mentors[key]
    assert.ok(m)
    assert.ok(m.fingerprint.funding?.value != null, `${key} 经费补助维度不应为空`)
    assert.ok(m.fingerprint.freedom?.value != null, `${key} 时间自由维度不应为空`)
  }

  const llmChipCount = list.filter(m => MENTOR_FILTER_MAP.get('dir_llm').test(m)).length
  const llmQueryCount = list.filter(m => matchesMentorQuery(m, '大模型')).length
  assert.equal(llmQueryCount, llmChipCount)

  const ma = mentors['计算机学院:马华东']
  assert.ok(ma)
  assert.deepEqual(ma.supervisors.map(s => s.name), ['傅慧源', '赵东'])
  assert.deepEqual(ma.supervisor.names, ['傅慧源', '赵东'])
  assert.equal(ma.actual_supervisor, '傅慧源、赵东')
})

// ---- Round 2 审核与验收修复回归测试 ----

test('workbench.snapshot() 与 read 返回的方案快照包含轻量 keys 与 names', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'polaris-snap-keys-'))
  try {
    const data = loadData()
    const store = createStore(dir, { lock: false })
    const wb = createWorkbench({ store, data })
    wb.addItems([
      { name: '付俊松', college: '网络空间安全学院' },
      { name: '芦效峰', college: '网络空间安全学院' },
    ])
    wb.setComparison([
      { name: '付俊松', college: '网络空间安全学院' },
      { name: '芦效峰', college: '网络空间安全学院' },
    ])
    const snapState = wb.addSnapshot('网安双人精选', '优先实习与平衡')
    assert.equal(snapState.snapshots.length, 1)
    const saved = snapState.snapshots[0]
    assert.equal(saved.count, 2)
    assert.deepEqual(saved.names, ['付俊松', '芦效峰'])
    assert.equal(saved.keys.length, 2)
    assert.ok(saved.keys.every(k => typeof k === 'string' && k.length > 0))
    assert.equal(saved.rows, undefined, '快照列表摘要不应携带重量级 rows')
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
})

test('parseStudentStipendForRadar 排除年份/985/211/房间号误判，同时保留真实学生月补助解析', () => {
  assert.equal(parseStudentStipendForRadar('2025年停发补助'), null)
  assert.equal(parseStudentStipendForRadar('2024年起按国家最低标准发放'), null)
  assert.equal(parseStudentStipendForRadar('985生源有补贴，211背景视情况而定'), null)
  assert.equal(parseStudentStipendForRadar('2023级在明光楼315室按组内规定'), null)
  assert.equal(parseStudentStipendForRadar('企业按月给导师8000元，无额外学生补助'), null)
  assert.equal(parseStudentStipendForRadar('企业按月给导师8000元，而学生本人每月实际到手仅800元。'), 800)
  assert.equal(parseStudentStipendForRadar('研一每月300元，研二每月500元，研三每月800元。'), 800)
  assert.equal(parseStudentStipendForRadar('各项合计约1000元，参与导师项目的话还能再加。'), 1000)
  assert.equal(parseStudentStipendForRadar('硕士阶段每月补贴四百元，博士为六百元。'), 600)
  assert.equal(parseStudentStipendForRadar('补助根据项目规模与难度发放，金额约为500—2000元。'), 2000)
  assert.equal(parseStudentStipendForRadar('每月2000元。'), 2000)

  const data = loadData()
  const { mentors } = buildInsights(data)
  const he = mentors['人工智能学院:何召锋']
  assert.ok(he, '应存在人工智能学院何召锋')
  assert.equal(he.fingerprint.funding?.value, 5, '何召锋 500—2000 元补助不应被年份正则误删，资助维应为 5')
})

test('学生分数/录取查询自动中文化 recommended/exam 并生成贴合场景的追问建议', () => {
  const cleaned = publicText('晏子尧在名册中招生类型为 recommended，属于推免（recommended），而非录取类型：exam。')
  assert.doesNotMatch(cleaned, /\brecommended\b|\bexam\b/i)
  assert.match(cleaned, /招生类型为 推免/)
  assert.match(cleaned, /录取类型：统考/)

  const studentMsg = publicMessage(
    {
      id: 'm-student',
      role: 'assistant',
      status: 'complete',
      content: '晏子尧为推免生，招生类型为 recommended，无初试成绩记录。',
      tools: [{ id: 't1', name: 'query', args: { from: 'students' }, status: 'complete', summary: '1 / 1 条' }],
      artifacts: [],
      sources: [],
    },
    { question: '看看晏子尧的考研分数' },
  )
  assert.doesNotMatch(studentMsg.content, /\brecommended\b/i)
  assert.ok(Array.isArray(studentMsg.followups) && studentMsg.followups.length >= 2)
  assert.ok(studentMsg.followups.some(item => /分数分布|冲稳保/.test(item.text)))
  assert.ok(!studentMsg.followups.some(item => /有类似的导师吗/.test(item.text)))
})

test('单字同音姓搜索生效：萧→肖、卢→芦、傅→付', () => {
  const data = loadData()
  const { list } = buildInsights(data)
  assert.ok(surnameVariants('萧').includes('肖'))
  assert.ok(surnameVariants('卢').includes('芦'))
  assert.ok(surnameVariants('傅').includes('付'))

  const xiaoHits = filterMentors(list, { query: '萧' })
  assert.ok(xiaoHits.length >= 5, `搜单字“萧”应命中多位肖姓导师，实际 ${xiaoHits.length}`)
  assert.ok(xiaoHits.some(m => m.name.startsWith('肖')))
  assert.ok(filterMentors(list, { query: '卢' }).some(m => m.name === '芦效峰'))
  assert.ok(filterMentors(list, { query: '傅' }).some(m => m.name === '付俊松'))
})

test('裸 HTML 标签剥离、图表上方指向纠偏与流式尾句防截断', () => {
  // 1. Bare <details><summary>...</summary></details> stripped in publicText & streaming, inline code preserved
  const rawHtml = '推荐结论如下。\n\n<details> <summary>网安学院综合培养体验推荐（5位）</summary></details>\n\n详见上方名单；示例代码 `<details>` 保留。'
  const cleanedHtml = publicText(rawHtml, { tables: [rankingArtifact] })
  assert.doesNotMatch(cleanedHtml.replace(/`[^`]+`/g, ''), /<details|<summary|<\/details|<\/summary/i)
  assert.match(cleanedHtml, /`<details>`/)

  const htmlFrames = []
  const htmlStream = createAnswerStream((_d, full) => htmlFrames.push(full), '', [rankingArtifact], '网安导师推荐')
  for (const ch of '推荐结论。\n\n<details> <summary>网安推荐（5位）</summary></details>\n\n名单见下表，对比见下方表格与柱状图。') {
    htmlStream.write(ch)
  }
  htmlStream.finish()
  assert.ok(htmlFrames.every(f => !/<details|<summary/i.test(f)), '流式过程绝不能闪现原始 HTML 标签')
  assert.match(htmlFrames.at(-1), /名单见上表/)
  assert.match(htmlFrames.at(-1), /见上方表格与柱状图/)
  assert.doesNotMatch(htmlFrames.at(-1), /见下表|下方表格/)

  // File card downward pointer must stay intact when no artifact tables or referencing 文件卡片
  assert.match(publicText('双击下方文件卡片打开查看。', { tables: [rankingArtifact] }), /下方文件卡片/)

  // 2. Delivery prompt explicitly states tables/charts are ABOVE prose and forbids HTML tags
  const dMsgs = deliveryMessages(
    { latestUserText: '网安导师推荐', messages: [{ role: 'user', content: '网安导师推荐' }] },
    { artifacts: [rankingArtifact], tools: [], files: [], content: '' },
    '',
    [],
    [],
  )
  assert.match(dMsgs[0].content, /渲染在本段正文上方/)
  assert.match(dMsgs[0].content, /见上方名单\/表格\/图表/)
  assert.match(dMsgs[0].content, /<details>/)

  // 3. Streaming clause strip after "，但" must never leave a dangling half-sentence
  const truncFrames = []
  const truncStream = createAnswerStream((_d, full) => truncFrames.push(full), '', [rankingArtifact], '对比几位网安导师')
  for (const ch of '南国顺的纪录居全院第 1，但记录中未单独列出实习安排。') {
    truncStream.write(ch)
  }
  truncStream.finish()
  assert.equal(truncFrames.at(-1), '南国顺的纪录居全院第 1。')
  assert.ok(!truncFrames.some(f => /，但$/.test(f)), '流式过程不应提前吐出悬空连词“，但”')
})

test('store purge/emptyTrash 落盘前先置 indexDirty，且 lib/plans.js 无遗留死导出', async () => {
  const storeSrc = fs.readFileSync(path.join(projectRootDir, 'server', 'store.js'), 'utf8')
  assert.match(storeSrc, /purge\(id\)[\s\S]*?indexDirty = true\s*searchDirty = true\s*persistIndexNow\(\)/)
  assert.match(storeSrc, /emptyTrash\(\)[\s\S]*?indexDirty = true\s*searchDirty = true\s*persistIndexNow\(\)/)
  const plansMod = await import('../lib/plans.js')
  assert.equal(plansMod.planError, undefined)
  assert.equal(plansMod.featureNames, undefined)
})

test('Round 1 #1：/api/sources/:id 对结构化表格来源按 mentor/q 精准过滤并统一 matched_entries', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'polaris-r1-sources-'))
  const store = createStore(tmpDir, { lock: false })
  const data = loadData()
  const app = createApplication({ store, data })
  const srv = http.createServer(app.handler)
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${srv.address().port}`
  try {
    const yang = await (await fetch(`${base}/api/sources/S3?mentor=${encodeURIComponent('杨文川')}`)).json()
    assert.ok(yang.table && Array.isArray(yang.table.rows))
    assert.ok(yang.table.rows.length >= 2, '杨文川在 S3 分班表中应有多条关联记录')
    assert.equal(yang.matched_entries, yang.table.rows.length)
    assert.equal(yang.matched_table_rows, yang.table.rows.length)
    assert.ok(yang.total_table_rows > yang.table.rows.length)
    assert.ok(yang.table.rows.every(row => row.mentor_name === '杨文川'))
    assert.deepEqual(yang.filtered_by, { mentor: '杨文川' })

    const fuHomophone = await (await fetch(`${base}/api/sources/S3?mentor=${encodeURIComponent('傅俊松')}`)).json()
    assert.ok(fuHomophone.table.rows.length >= 1)
    assert.equal(fuHomophone.matched_entries, fuHomophone.table.rows.length)
    assert.ok(fuHomophone.table.rows.every(row => row.mentor_name === '付俊松'))

    const studentQ = await (await fetch(`${base}/api/sources/S3?q=${encodeURIComponent('晏子尧')}`)).json()
    assert.equal(studentQ.matched_entries, 1)
    assert.equal(studentQ.table.rows.length, 1)
    assert.equal(studentQ.table.rows[0].student_name, '晏子尧')
    assert.equal(studentQ.table.rows[0].mentor_name, '吕昕晨')

    const miss = await (await fetch(`${base}/api/sources/S3?mentor=${encodeURIComponent('不存在导师甲')}`)).json()
    assert.equal(miss.matched_entries, 0)
    assert.equal(miss.table.rows.length, 0)
  } finally {
    await app.cancelAll()
    await new Promise(resolve => srv.close(resolve))
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }
})

test('Round 1 #2：分档月补助数值解析在查询/图表/洞察/工作台一致生效且无年份/985误判', () => {
  assert.deepEqual(parseMonthlyStipendRange('研一每月500元，研二每月1000元。'), { min: 500, max: 1000 })
  assert.deepEqual(parseMonthlyStipendRange('研一每月300元，研二每月500元，研三每月800元。'), { min: 300, max: 800 })
  assert.deepEqual(parseMonthlyStipendRange('硕士阶段每月补贴四百元，博士为六百元；一旦表现不理想，补贴就会被停发。'), { min: 400, max: 600 })
  assert.deepEqual(parseMonthlyStipendRange('硕士研究生每月600—1500元，依据工作量核定，且发放较为及时。'), { min: 600, max: 1500 })
  assert.deepEqual(parseMonthlyStipendRange('项目方向每月1000元，研究方向每月800元。'), { min: 800, max: 1000 })
  assert.equal(parseMonthlyStipendRange('2025年每月停发补助'), null)
  assert.equal(parseMonthlyStipendRange('985生源每月按情况发放'), null)
  assert.equal(parseMonthlyStipendRange('企业按月给导师8000元，而学生本人每月实际到手仅800元。'), null)
  assert.equal(parseMonthlyStipendRange('硕士一年级每月大约1000元；实习酬劳按天结算，每天在200元以上。'), null)

  const data = loadData()
  const runtime = createToolRuntime(data)
  const q = runtime.execute('query', {
    from: 'mentors',
    filters: [{ field: 'name', op: 'in', value: ['付俊松', '杨文川', '刘建毅', '郭燕慧', '芦效峰'] }],
    select: ['name', 'rating', 'stipend_monthly_min', 'stipend_monthly_max', 'stipend_text'],
  })
  const liu = q.rows.find(r => r.name === '刘建毅')
  const lu = q.rows.find(r => r.name === '芦效峰')
  assert.equal(liu.stipend_monthly_min, 500)
  assert.equal(liu.stipend_monthly_max, 1000)
  assert.equal(lu.stipend_monthly_min, 300)
  assert.equal(lu.stipend_monthly_max, 800)

  const chart = runtime.execute('visualize', {
    from: q.ref,
    type: 'bar',
    x: 'name',
    y: ['stipend_monthly_max', 'rating'],
    title: '网安五位导师补助与评分对比',
  })
  assert.equal(chart.artifact.rows.find(r => r.name === '刘建毅').stipend_monthly_max, 1000)

  const { mentors } = buildInsights(data)
  const liuInsight = mentors['网络空间安全学院:刘建毅']
  assert.equal(liuInsight.stipend_monthly_min, 500)
  assert.equal(liuInsight.stipend_monthly_max, 1000)
  assert.equal(liuInsight.stipend, 1000)
})

test('Round 1 #3：学生跨表直查提示、长对话空查早停与未命中导师追问胶囊修复', async () => {
  const data = loadData()
  const runtime = createToolRuntime(data)

  // 1. Cross-dataset hints prevent blind loops when querying exams/mentors/search for a recommended student
  const examMiss = runtime.execute('query', { from: 'exams', filters: [{ field: 'student_name', op: 'eq', value: '晏子尧' }] })
  assert.equal(examMiss.rows.length, 0)
  assert.ok(examMiss.notes.some(n => n.includes('students') && n.includes('吕昕晨') && /推免|保研/.test(n)), `应提示晏子尧在 students 中: ${JSON.stringify(examMiss.notes)}`)

  const mentorMiss = runtime.execute('query', { from: 'mentors', filters: [{ field: 'name', op: 'eq', value: '晏子尧' }] })
  assert.equal(mentorMiss.rows.length, 0)
  assert.ok(mentorMiss.notes.some(n => n.includes('students') && n.includes('吕昕晨')))

  const searchMiss = runtime.execute('search', { terms: ['晏子尧'] })
  assert.equal(searchMiss.rows.length, 0)
  assert.ok(searchMiss.notes.some(n => n.includes('students') && n.includes('吕昕晨')))

  // 2. Follow-up chips hide "查看该导师的培养评价" when not found or no mentor matched
  const notFoundMsg = publicMessage(
    {
      id: 'm-miss',
      role: 'assistant',
      status: 'complete',
      content: '现有资料中没有晏子尧的考研成绩，也没有查到他作为导师纳入招生名单的记录。',
      tools: [{ id: 't1', name: 'query', args: { from: 'exams' }, status: 'complete', result: { rows: [], returned: 0, total: 0 } }],
      artifacts: [],
      sources: [],
    },
    { question: '看看晏子尧的考研分数' },
  )
  assert.ok(!notFoundMsg.followups?.some(item => item.text === '查看该导师的培养评价'))

  const unlinkedExamMsg = publicMessage(
    {
      id: 'm-unlinked',
      role: 'assistant',
      status: 'complete',
      content: '该考生进入复试，初试成绩 360 分，暂未关联到具体导师。',
      tools: [{ id: 't1', name: 'query', args: { from: 'exams' }, status: 'complete', result: { rows: [{ student_name: '张*', program: '网络空间安全', mentor_name: null, score_first: 360 }], returned: 1, total: 1 } }],
      artifacts: [],
      sources: [],
    },
    { question: '看看张*的考研分数' },
  )
  assert.ok(!unlinkedExamMsg.followups?.some(item => item.text === '查看该导师的培养评价'))

  const hitMentorMsg = publicMessage(
    {
      id: 'm-hit',
      role: 'assistant',
      status: 'complete',
      content: '晏子尧为 2026 年网络与信息安全专业推免生，导师为吕昕晨，无考研初试成绩。',
      tools: [{ id: 't1', name: 'query', args: { from: 'students' }, status: 'complete', result: { rows: [{ student_name: '晏子尧', mentor_name: '吕昕晨', program: '网络与信息安全' }], returned: 1, total: 1 } }],
      artifacts: [],
      sources: [],
    },
    { question: '看看晏子尧的考研分数' },
  )
  assert.ok(hitMentorMsg.followups?.some(item => item.text === '查看该导师的培养评价'))

  // 3. Long-context direct student lookup & empty-loop early stop via mock LLM server
  const calls = []
  let mode = 'student_hit'
  const mockLlm = http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    calls.push(body)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = delta => res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: null }] })}\n\n`)
    const finish = () => {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 } })}\n\n`)
      res.end('data: [DONE]\n\n')
    }
    const sys = body.messages[0]?.content || ''
    if (sys.startsWith('你是北极星，现在向用户交付最终答复')) {
      send({ content: mode === 'student_hit' ? '晏子尧为网络与信息安全专业2026年推免生，导师为吕昕晨，无初试成绩。[S3]' : '现有资料中未查到该考生的记录。' })
      finish()
      return
    }
    const toolCount = body.messages.filter(m => m.role === 'tool').length
    if (mode === 'student_hit') {
      if (toolCount === 0) {
        send({ tool_calls: [{ index: 0, id: 'call-stu-1', type: 'function', function: { name: 'query', arguments: JSON.stringify({ from: 'students', filters: [{ field: 'student_name', op: 'eq', value: '晏子尧' }] }) } }] })
        finish()
        return
      }
      send({ content: '已查到晏子尧为吕昕晨导师推免生，无初试成绩。' })
      finish()
      return
    }
    // mode === 'empty_loop': keep issuing distinct empty queries unless tool_choice === 'none'
    if (body.tool_choice === 'none') {
      send({ content: '现有资料中未查到该考生记录。' })
      finish()
      return
    }
    const queries = [
      { from: 'exams', filters: [{ field: 'student_name', op: 'eq', value: '不存在学生甲' }] },
      { from: 'students', filters: [{ field: 'student_name', op: 'eq', value: '不存在学生甲' }] },
      { from: 'mentors', filters: [{ field: 'name', op: 'eq', value: '不存在学生甲' }] },
      { from: 'profiles', filters: [{ field: 'name', op: 'eq', value: '不存在学生甲' }] },
      { from: 'reviews', filters: [{ field: 'text', op: 'contains', value: '不存在学生甲' }] },
    ]
    const nextArgs = queries[toolCount % queries.length]
    send({ tool_calls: [{ index: 0, id: `empty-${toolCount}`, type: 'function', function: { name: 'query', arguments: JSON.stringify(nextArgs) } }] })
    finish()
  })
  await new Promise(resolve => mockLlm.listen(0, '127.0.0.1', resolve))
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'polaris-r1-agent-'))
  try {
    const store = createStore(tmpDir, { lock: false })
    const cfg = { baseUrl: `http://127.0.0.1:${mockLlm.address().port}`, apiKey: 'test', model: 'mock', contextWindow: 128000, reasoningEffort: 'off', reasoningOptions: ['off'] }

    // 3a. Simulate 4-turn chat history asking about 晏子尧
    const longChat = store.get(store.create().id)
    for (let i = 1; i <= 3; i++) {
      longChat.messages.push({ id: `u${i}`, role: 'user', content: `历史问题 ${i}` }, { id: `a${i}`, role: 'assistant', status: 'complete', content: `历史回答 ${i}` })
      longChat.modelMessages.push({ role: 'user', content: `历史问题 ${i}` }, { role: 'assistant', content: `历史回答 ${i}` })
    }
    const ac1 = new AbortController()
    const res1 = await runAgent({ chat: longChat, text: '看看晏子尧的考研分数', data, dataRevision: 'r1', config: cfg, store, emit: () => {}, signal: ac1.signal })
    assert.equal(res1.status, 'complete')
    assert.match(res1.content, /吕昕晨/)
    assert.ok(calls[0].messages[0].content.includes('直查提示') && calls[0].messages[0].content.includes('晏子尧'))
    assert.equal(res1.tools.length, 1, '长对话中查晏子尧应一步命中 students')

    // 3b. Empty-loop early stop stops after 3 empty rounds instead of 12 rounds
    calls.length = 0
    mode = 'empty_loop'
    const emptyChat = store.get(store.create().id)
    const ac2 = new AbortController()
    const res2 = await runAgent({ chat: emptyChat, text: '看看不存在学生甲的考研分数', data, dataRevision: 'r1', config: cfg, store, emit: () => {}, signal: ac2.signal })
    assert.equal(res2.status, 'complete')
    assert.ok(res2.tools.length <= 3, `连续空查应在 3 轮内早停，实际调用 ${res2.tools.length} 次`)
  } finally {
    await new Promise(resolve => mockLlm.close(resolve))
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }
})

test('Round 1 #4：候选库自定义清单重命名 PATCH /api/workbench/lists/:id 校验与持久化', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'polaris-r1-lists-'))
  const store = createStore(tmpDir, { lock: false })
  const data = loadData()
  const app = createApplication({ store, data })
  const srv = http.createServer(app.handler)
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${srv.address().port}`
  const postJson = (url, method, body) =>
    fetch(url, { method, headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }))
  try {
    const r1 = await postJson(`${base}/api/workbench/lists`, 'POST', { name: '第一梯队' })
    assert.equal(r1.status, 200)
    const r2 = await postJson(`${base}/api/workbench/lists`, 'POST', { name: '保底清单' })
    assert.equal(r2.status, 200)
    const listId = r1.body.lists.find(l => l.name === '第一梯队').id

    // Rename succeeds and returns updated workbench snapshot
    const renamed = await postJson(`${base}/api/workbench/lists/${listId}`, 'PATCH', { name: '  冲刺目标  ' })
    assert.equal(renamed.status, 200)
    assert.equal(renamed.body.lists.find(l => l.id === listId).name, '冲刺目标')

    // Reject duplicate name
    const dup = await postJson(`${base}/api/workbench/lists/${listId}`, 'PATCH', { name: '保底清单' })
    assert.equal(dup.status, 400)
    assert.match(dup.body.error, /同名/)

    // Reject empty & overly long name
    const empty = await postJson(`${base}/api/workbench/lists/${listId}`, 'PATCH', { name: '   ' })
    assert.equal(empty.status, 400)
    const tooLong = await postJson(`${base}/api/workbench/lists/${listId}`, 'PATCH', { name: '长'.repeat(81) })
    assert.equal(tooLong.status, 400)

    // Persisted across reload
    const freshBoard = createWorkbench({ store: createStore(tmpDir, { lock: false }), data })
    assert.equal(freshBoard.snapshot().lists.find(l => l.id === listId).name, '冲刺目标')
  } finally {
    await app.cancelAll()
    await new Promise(resolve => srv.close(resolve))
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }
})

test('Round 1 #5：清洗原始字段多重指导学科前缀、竖线分隔与研究方向尾随逗号', async () => {
  assert.equal(formatDisciplineText('博士指导学科：指导学科：指导学博学科：083500|软件工程'), '学术博士：083500 · 软件工程')
  assert.equal(cleanDirectionText('大数据分析、移动与互联网软件,'), '大数据分析、移动与互联网软件')
  assert.equal(cleanDirectionText('嵌入式人工智能,移动智能感知,智能网络,'), '嵌入式人工智能,移动智能感知,智能网络')

  const data = loadData()
  const { list } = buildInsights(data)
  for (const item of list) {
    if (item.doctoral_evidence) {
      assert.doesNotMatch(item.doctoral_evidence, /指导学科[：:]\s*指导/, `${item.name} doctoral_evidence 不应含重复前缀`)
      assert.doesNotMatch(item.doctoral_evidence, /\d{6}\|/, `${item.name} doctoral_evidence 不应残留竖线`)
    }
    for (const field of ['directions', 'personal_directions', 'research_areas']) {
      if (item[field]) {
        assert.doesNotMatch(item[field], /[,，、;；]\s*$/, `${item.name} ${field} 不应残留尾随标点: ${item[field]}`)
      }
    }
  }

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'polaris-r1-clean-'))
  try {
    const wb = createWorkbench({ store: createStore(tmpDir, { lock: false }), data })
    const sample = list.find(m => m.name === '卞佳丽') || list[0]
    const detail = wb.detail(sample.key)
    assert.doesNotMatch(detail.research_areas || '', /[,，、;；]\s*$/)
    const docMentor = list.find(m => m.name === '安达')
    if (docMentor) {
      const docDetail = wb.detail(docMentor.key)
      assert.doesNotMatch(docDetail.doctoral_evidence || '', /指导学科[：:]\s*指导|\d{6}\|/)
      assert.doesNotMatch(docDetail.research_evidence || '', /博士指导学科[：:]\s*指导学科[：:]/)
    }
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }
})

test('Round 1 #6：择导画像 PUT /api/profile 严格校验 score 字段拒绝中文与非法值', async () => {
  assert.equal(normalizeProfile({ score: null }).score, null)
  assert.equal(normalizeProfile({ score: '' }).score, null)
  assert.equal(normalizeProfile({ score: '   ' }).score, null)
  assert.equal(normalizeProfile({ score: 385 }).score, 385)
  assert.equal(normalizeProfile({ score: '402' }).score, 402)
  assert.throws(() => normalizeProfile({ score: '三百八' }), /0–500/)
  assert.throws(() => normalizeProfile({ score: '380分' }), /0–500/)
  assert.throws(() => normalizeProfile({ score: 'abc' }), /0–500/)
  assert.throws(() => normalizeProfile({ score: -5 }), /0–500/)
  assert.throws(() => normalizeProfile({ score: 501 }), /0–500/)
  assert.throws(() => normalizeProfile({ score: true }), /0–500/)

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'polaris-r1-profile-'))
  const store = createStore(tmpDir, { lock: false })
  const app = createApplication({ store, data: loadData() })
  const srv = http.createServer(app.handler)
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${srv.address().port}`
  try {
    const badRes = await fetch(`${base}/api/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ score: '三百八十分' }),
    })
    assert.equal(badRes.status, 400)
    const badJson = await badRes.json()
    assert.match(badJson.error, /0–500/)

    const okRes = await fetch(`${base}/api/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ score: '390' }),
    })
    assert.equal(okRes.status, 200)
    const okJson = await okRes.json()
    assert.equal(okJson.profile.score, 390)
  } finally {
    await app.cancelAll()
    await new Promise(resolve => srv.close(resolve))
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }
})

test('Real Mid-Run Agent Steer: POST /api/chats/:id/steer 支持运行中实时纠偏、持久化 steers 且不产生已停止报错', async () => {
  const seenRequests = []
  let releaseFirstRequest = null
  const mockLlm = http.createServer(async (req, res) => {
    if (req.url === '/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'steer-model', name: 'Steer Model', context_window: 32768, max_output_tokens: 4096 }] }))
      return
    }
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw || '{}')
    seenRequests.push(body)
    const lastUserMsg = [...(body.messages || [])].reverse().find(m => m.role === 'user')?.content || ''
    const isDelivery = body.messages?.[0]?.content?.startsWith('你是北极星，现在向用户交付最终答复')
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    if (isDelivery) {
      const payload = JSON.parse(lastUserMsg)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: payload.approved_plan || '已完成纠偏答复。' }, finish_reason: null }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`)
      res.end('data: [DONE]\n\n')
      return
    }
    if (!lastUserMsg.includes('【用户实时引导/纠偏】')) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '正在分析初始问题...' }, finish_reason: null }] })}\n\n`)
      const timer = setTimeout(() => {
        if (res.destroyed || res.writableEnded) return
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '未收到引导前的默认回复。' }, finish_reason: null }] })}\n\n`)
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`)
        res.end('data: [DONE]\n\n')
      }, 4000)
      releaseFirstRequest = () => clearTimeout(timer)
      res.on('close', () => clearTimeout(timer))
      return
    }
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '已按实时引导修正为避雷导师清单。' }, finish_reason: null }] })}\n\n`)
    res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`)
    res.end('data: [DONE]\n\n')
  })
  await new Promise(resolve => mockLlm.listen(0, '127.0.0.1', resolve))
  const llmUrl = `http://127.0.0.1:${mockLlm.address().port}`

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'polaris-steer-test-'))
  let app, srv
  try {
    const store = createStore(tmpDir, { lock: false })
    store.write('config', {
      baseUrl: llmUrl,
      apiKey: 'test-key',
      model: 'steer-model',
      reasoningEffort: 'off',
      models: [{ id: 'steer-model', name: 'Steer Model', contextWindow: 32768, maxOutputTokens: 4096 }],
    })
    const cfg = createConfig(store)
    app = createApplication({ store, config: cfg, data: loadData() })
    srv = http.createServer(app.handler)
    await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${srv.address().port}`
    const headers = { 'Content-Type': 'application/json', Origin: base }
    const createRes = await fetch(`${base}/api/chats`, { method: 'POST', headers, body: JSON.stringify({}) })
    const chat = await createRes.json()

    // 400 on empty steer text
    const emptyRes = await fetch(`${base}/api/chats/${chat.id}/steer`, { method: 'POST', headers, body: JSON.stringify({ message: '   ' }) })
    assert.equal(emptyRes.status, 400)

    // 409 when chat is idle (not running)
    const idleRes = await fetch(`${base}/api/chats/${chat.id}/steer`, { method: 'POST', headers, body: JSON.stringify({ message: '避雷' }) })
    assert.equal(idleRes.status, 409)

    // Launch slow run (returns SSE stream directly)
    const sseEvents = []
    const sseCtrl = new AbortController()
    const msgRes = await fetch(`${base}/api/chats/${chat.id}/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: '计算机壁垒导师' }),
      signal: sseCtrl.signal,
    })
    assert.equal(msgRes.status, 200)
    const ssePromise = (async () => {
      const reader = msgRes.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const parts = buf.split('\n\n')
        buf = parts.pop() || ''
        for (const part of parts) {
          const ev = part.match(/^event:\s*(.+)$/m)?.[1]?.trim()
          const dataLine = part.match(/^data:\s*(.+)$/m)?.[1]
          if (ev) sseEvents.push({ event: ev, data: dataLine ? JSON.parse(dataLine) : null })
          if (ev === 'done' || ev === 'error' || ev === 'canceled') return
        }
      }
    })().catch(() => {})

    // Wait until initial LLM request is in-flight, then steer mid-run
    const waitStart = Date.now()
    while (seenRequests.length < 1 && Date.now() - waitStart < 5000) {
      await new Promise(r => setTimeout(r, 30))
    }
    assert.ok(seenRequests.length >= 1, '首轮 LLM 请求应已发出')

    const steerRes = await fetch(`${base}/api/chats/${chat.id}/steer`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ message: '是避雷不是壁垒' }),
    })
    assert.equal(steerRes.status, 202)
    const steerJson = await steerRes.json()
    assert.equal(steerJson.steered, true)
    assert.equal(steerJson.steer.text, '是避雷不是壁垒')

    await ssePromise
    sseCtrl.abort()

    assert.ok(sseEvents.some(e => e.event === 'steer'), '应发出 SSE steer 事件')
    assert.ok(sseEvents.some(e => e.event === 'done'), 'steer 后应正常 done')
    assert.equal(sseEvents.some(e => e.event === 'canceled'), false, 'steer 不应触发 canceled 事件')
    assert.ok(
      seenRequests.some(reqBody => (reqBody.messages || []).some(m => m.role === 'user' && String(m.content).includes('【用户实时引导/纠偏】') && String(m.content).includes('是避雷不是壁垒'))),
      '后续模型请求应包含实时引导纠偏上下文'
    )

    const chatRes = await fetch(`${base}/api/chats/${chat.id}`)
    const chatData = await chatRes.json()
    const assistantMsg = chatData.messages.findLast(m => m.role === 'assistant')
    assert.equal(assistantMsg.status, 'complete')
    assert.match(assistantMsg.content, /已按实时引导修正为避雷导师清单/)
    assert.equal(assistantMsg.steers?.length, 1)
    assert.equal(assistantMsg.steers[0].text, '是避雷不是壁垒')

    // Verify PATCH /api/chats/:id { pinned } persists & sorts pinned chat first
    const chat2Res = await fetch(`${base}/api/chats`, { method: 'POST', headers, body: JSON.stringify({}) })
    const chat2 = await chat2Res.json()
    const pinRes = await fetch(`${base}/api/chats/${chat.id}`, { method: 'PATCH', headers, body: JSON.stringify({ pinned: true }) })
    assert.equal(pinRes.status, 200)
    const pinJson = await pinRes.json()
    assert.equal(pinJson.pinned, true)
    const listRes = await fetch(`${base}/api/chats`)
    const listJson = await listRes.json()
    assert.equal(listJson.chats[0].id, chat.id, '置顶对话应排在历史列表最前')
    assert.equal(listJson.chats[0].pinned, true)

    // Verify POST /api/chats/:id/edit edits the user message in-place & regenerates cleanly
    const userMsg = chatData.messages.find(m => m.role === 'user')
    const editRes = await fetch(`${base}/api/chats/${chat.id}/edit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ messageId: userMsg.id, text: '【用户实时引导/纠偏】计算机避雷导师' }),
    })
    assert.equal(editRes.status, 200)
    // Consume SSE to completion
    const editReader = editRes.body.getReader()
    while (!(await editReader.read()).done) {}
    const afterEditRes = await fetch(`${base}/api/chats/${chat.id}`)
    const afterEdit = await afterEditRes.json()
    assert.equal(afterEdit.messages.filter(m => m.role === 'user').length, 1, '编辑首条提问后不应残留旧回合')
    assert.match(afterEdit.messages[0].content, /计算机避雷导师/)
    assert.equal(afterEdit.messages.at(-1).status, 'complete')
  } finally {
    releaseFirstRequest?.()
    if (app) await app.cancelAll()
    if (srv) await new Promise(resolve => srv.close(resolve))
    await new Promise(resolve => { mockLlm.closeAllConnections(); mockLlm.close(resolve) })
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }
})
