import { fieldLabels } from '../fields.js'
import { parseConservativeNumber } from '../formatting.js'
import { publicArtifact, publicMessages } from '../presentation.js'
import {
  dedupeSources,
  isInternalField,
  normalizeExportDocument,
  parseMarkdownBlocks,
  preGuardPublicText,
  safePublicWebUrl,
  sanitizeText,
  todayShanghai,
} from './model.js'
import {
  isPlainObject,
  ownLookup,
  safeNumber,
  safeString,
  sanitizeObjectArray,
  stripPrivateNoteColumnsFromArtifact,
} from './shared.js'

const KNOWN_PUBLIC_TOOLS = new Set([
  'catalog',
  'search',
  'query',
  'join',
  'aggregate',
  'visualize',
])

function preGuardTextField(val) {
  if (typeof val === 'string') return preGuardPublicText(val)
  if (val == null) return val
  return preGuardPublicText(safeString(val))
}

function preGuardSourceInput(source) {
  if (!isPlainObject(source)) return source
  return {
    ...source,
    ...(source.id !== undefined ? { id: safeString(source.id) } : {}),
    ...(source.url !== undefined ? { url: typeof source.url === 'string' ? (safePublicWebUrl(source.url) || '') : undefined } : {}),
    ...(source.title !== undefined ? { title: preGuardTextField(source.title) } : {}),
    ...(source.kind !== undefined ? { kind: preGuardTextField(source.kind) } : {}),
    ...(source.scope !== undefined ? { scope: preGuardTextField(source.scope) } : {}),
    ...(source.publisher !== undefined ? { publisher: preGuardTextField(source.publisher) } : {}),
    ...(source.year !== undefined ? { year: safeNumber(source.year) ?? (safeString(source.year) || undefined) } : {}),
    ...(source.published_at !== undefined ? { published_at: safeString(source.published_at) || undefined } : {}),
    ...(source.fetched_at !== undefined ? { fetched_at: safeString(source.fetched_at) || undefined } : {}),
  }
}

function preGuardCellVal(val, seen = new WeakSet()) {
  if (val == null) return null
  if (typeof val === 'string') return preGuardPublicText(val)
  if (typeof val === 'number') return Number.isFinite(val) ? val : null
  if (typeof val === 'boolean') return val
  if (typeof val === 'bigint' || typeof val === 'symbol') return String(val)
  if (Array.isArray(val)) {
    if (seen.has(val)) return null
    seen.add(val)
    return val.map(item => preGuardCellVal(item, seen))
  }
  const str = safeString(val)
  return str ? preGuardPublicText(str) : null
}

function toNullProtoRow(row) {
  const out = Object.create(null)
  for (const [k, v] of Object.entries(row)) {
    Object.defineProperty(out, k, {
      value: preGuardCellVal(v),
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return out
}

function sanitizeArtifactInput(artifact) {
  if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact)) return null
  if (!Array.isArray(artifact.columns) || !Array.isArray(artifact.rows)) return null
  const columns = artifact.columns
    .filter(c => c && typeof c === 'object' && !Array.isArray(c) && typeof c.key === 'string' && c.key)
    .map(c => ({
      key: c.key,
      ...(c.label !== undefined ? { label: preGuardTextField(c.label) } : {}),
      type: typeof c.type === 'string' && c.type ? c.type : 'unknown',
      ...(typeof c.role === 'string' && c.role ? { role: c.role } : {}),
    }))
  if (!columns.length) return null
  const hasBadRows = artifact.rows.some(r => !r || typeof r !== 'object' || Array.isArray(r))
  const rawRows = hasBadRows ? [] : artifact.rows
  const rawRowNotes = Array.isArray(artifact.row_notes) ? (hasBadRows ? [] : artifact.row_notes) : undefined
  if (hasBadRows) {
    artifact.rows.forEach((r, idx) => {
      if (r && typeof r === 'object' && !Array.isArray(r)) {
        rawRows.push(r)
        if (rawRowNotes) rawRowNotes.push(artifact.row_notes[idx])
      }
    })
  }
  const rowNotes = rawRowNotes?.map(n => preGuardTextField(n) ?? '')
  const rows = rawRows.map(toNullProtoRow)

  const purpose = typeof artifact.purpose === 'string' ? artifact.purpose : undefined
  const artType = typeof artifact.type === 'string' ? artifact.type : undefined
  const hasOrdinal = columns.some(c => c.role === 'ordinal' || /推荐序|序号|排名|名次|(?:^|_)(?:rank|position)$|序$/i.test(c.key))
  const nameCol = columns.find(c => c.key === 'name' || c.key === 'mentor_name')
  if (
    rows.length >= 2 &&
    (purpose === 'recommendation' || (!purpose && hasOrdinal)) &&
    nameCol &&
    !columns.some(c => c.key === 'student_name')
  ) {
    for (const row of rows) {
      for (const key of ['name', 'mentor_name']) {
        if (key === nameCol.key || Object.hasOwn(row, key)) {
          const val = row[key]
          if (typeof val !== 'string' || !val) {
            row[key] = typeof val === 'number' || typeof val === 'boolean' ? String(val) : (key === nameCol.key ? '—' : '')
          }
        }
      }
    }
  }

  const normalizedY = artifact.y === undefined
    ? undefined
    : (Array.isArray(artifact.y) ? artifact.y.filter(v => typeof v === 'string') : (typeof artifact.y === 'string' && artifact.y ? [artifact.y] : []))
  const normalizedSources = artifact.sources === undefined
    ? undefined
    : sanitizeObjectArray(artifact.sources).map(preGuardSourceInput)
  return {
    ...artifact,
    ...(artifact.id !== undefined ? { id: safeString(artifact.id) } : {}),
    ...(purpose !== undefined ? { purpose } : {}),
    ...(artType !== undefined ? { type: artType } : {}),
    ...(typeof artifact.x === 'string' ? { x: artifact.x } : { x: undefined }),
    ...(typeof artifact.color_by === 'string' ? { color_by: artifact.color_by } : { color_by: undefined }),
    ...(artifact.title !== undefined ? { title: preGuardTextField(artifact.title) } : {}),
    ...(artifact.description !== undefined ? { description: preGuardTextField(artifact.description) } : {}),
    columns,
    rows,
    ...(artifact.row_notes !== undefined ? { row_notes: rowNotes } : {}),
    ...(normalizedY !== undefined ? { y: normalizedY } : {}),
    ...(normalizedSources !== undefined ? { sources: normalizedSources } : {}),
  }
}

export function buildArtifactDocument(options = {}) {
  const safeOpts = isPlainObject(options) ? options : {}
  const { artifacts = [], title: rawTitle, subtitle: rawSubtitle } = safeOpts
  const inputList = Array.isArray(artifacts) ? artifacts : [artifacts]
  const cleanArtifacts = inputList
    .map(sanitizeArtifactInput)
    .filter(Boolean)
    .map(a => publicArtifact({ ...a, type: 'table' }))
    .filter(Boolean)

  if (!cleanArtifacts.length) {
    throw new Error('没有可导出的有效数据表')
  }

  const docTitle = safeString(rawTitle) || (cleanArtifacts.length === 1 ? (safeString(cleanArtifacts[0].title) || '北极星推荐与分析数据表') : '北极星推荐与分析数据表')
  const subtitle = safeString(rawSubtitle)
  const totalRows = cleanArtifacts.reduce((sum, a) => sum + (a.rows?.length || 0), 0)
  const sources = dedupeSources(cleanArtifacts.flatMap(a => a.sources || []))

  const tables = cleanArtifacts.map(a => ({
    sheetName: safeString(a.title) || '数据表',
    title: safeString(a.title) || docTitle,
    description: safeString(a.description) || `共 ${a.rows?.length || 0} 条记录`,
    columns: a.columns,
    rows: a.rows,
  }))

  const sections = cleanArtifacts
    .filter(a => safeString(a.description))
    .map(a => ({
      heading: safeString(a.title) || '数据说明',
      level: 3,
      paragraphs: [safeString(a.description)],
    }))

  return normalizeExportDocument({
    title: docTitle,
    subtitle: subtitle || `${todayShanghai()} · 北极星 Polaris · 共 ${cleanArtifacts.length} 张表 · ${totalRows} 条记录`,
    kind: 'table',
    summaryCards: [
      { label: '数据表数', value: `${cleanArtifacts.length} 张` },
      { label: '总记录数', value: `${totalRows} 条` },
      { label: '参考来源', value: `${sources.length} 项` },
    ],
    sections,
    tables,
    sources,
  })
}

export function markdownBlocksToSectionsAndTables(markdown, baseTitle = '分析内容') {
  const blocks = parseMarkdownBlocks(markdown)
  const sections = []
  const tables = []
  let current = null

  const newContinuation = () => {
    current = { heading: '', level: 3, paragraphs: [], bullets: [], quote: null, tables: [] }
    sections.push(current)
    return current
  }

  const ensureSection = (heading = baseTitle, level = 2) => {
    if (!current) {
      current = { heading, level, paragraphs: [], bullets: [], quote: null, tables: [] }
      sections.push(current)
    }
    return current
  }

  // Renderers output slots per section in a fixed order:
  // quote -> paragraphs -> bullets -> tables.
  // Start a fresh untitled continuation section whenever appending a block
  // would jump backward in that slot order, preserving exact reading order.
  const ensureOrderedSection = blockType => {
    const sec = ensureSection()
    if (blockType === 'quote') {
      if (sec.quote || sec.paragraphs.length > 0 || sec.bullets.length > 0 || sec.tables.length > 0) {
        return newContinuation()
      }
      return sec
    }
    if (blockType === 'paragraph' || blockType === 'code') {
      if (sec.bullets.length > 0 || sec.tables.length > 0) {
        return newContinuation()
      }
      return sec
    }
    if (blockType === 'list') {
      if (sec.tables.length > 0) {
        return newContinuation()
      }
      return sec
    }
    return sec
  }

  for (const block of blocks) {
    if (block.type === 'heading') {
      current = {
        heading: block.text,
        level: block.level >= 3 ? 3 : 2,
        paragraphs: [],
        bullets: [],
        quote: null,
        tables: [],
      }
      sections.push(current)
    } else if (block.type === 'paragraph') {
      ensureOrderedSection('paragraph').paragraphs.push(block.text)
    } else if (block.type === 'list') {
      ensureOrderedSection('list').bullets.push(...block.items)
    } else if (block.type === 'quote') {
      const sec = ensureOrderedSection('quote')
      sec.quote = block.text
    } else if (block.type === 'code') {
      ensureOrderedSection('code').paragraphs.push(block.text)
    } else if (block.type === 'table') {
      const sec = ensureSection()
      const cols = block.headers.map((h, i) => ({
        key: `col_${i}`,
        label: h || `列${i + 1}`,
        type: 'unknown',
      }))
      const rows = block.rows.map(cells => {
        const obj = {}
        cols.forEach((col, idx) => {
          const raw = cells[idx] ?? ''
          const parsedNum = parseConservativeNumber(raw, col)
          obj[col.key] = parsedNum !== null ? parsedNum : raw
        })
        return obj
      })
      const headingLabel = sec.heading || [...sections].reverse().find(s => s.heading)?.heading || ''
      const tableObj = {
        sheetName: headingLabel || `附表 ${tables.length + 1}`,
        title: headingLabel || `正文数据表 ${tables.length + 1}`,
        description: `提取自正文 Markdown 表格（共 ${rows.length} 行）`,
        columns: cols,
        rows,
      }
      tables.push(tableObj)
      sec.tables.push(tableObj)
    }
  }

  return { sections, tables }
}

export function buildChatDocument(options = {}) {
  const safeOpts = isPlainObject(options) ? options : {}
  const { chat, messageId = null, title: rawTitle, includeNotes = true } = safeOpts
  const showNotes = includeNotes !== false
  if (!isPlainObject(chat) || !Array.isArray(chat.messages)) {
    throw new Error('缺少对话记录')
  }
  const rawMessages = chat.messages.filter(isPlainObject)
  // Pre-select the requested message + its preceding user question BEFORE sanitizing unrelated turns.
  let messagesToProcess = rawMessages
  if (messageId) {
    const targetId = safeString(messageId)
    const rawIdx = rawMessages.findIndex(m => safeString(m.id) === targetId)
    if (rawIdx < 0) throw new Error('未找到指定的回复消息')
    let prevUser = null
    for (let i = rawIdx - 1; i >= 0; i -= 1) {
      if (safeString(rawMessages[i]?.role) === 'user') {
        prevUser = rawMessages[i]
        break
      }
    }
    messagesToProcess = prevUser ? [prevUser, rawMessages[rawIdx]] : [rawMessages[rawIdx]]
  }
  const sanitizedMessages = messagesToProcess
    .map(m => ({
      ...m,
      ...(m.id !== undefined ? { id: safeString(m.id) } : {}),
      role: typeof m.role === 'string' ? m.role : safeString(m.role),
      ...(m.status !== undefined ? { status: typeof m.status === 'string' ? m.status : safeString(m.status) } : {}),
      artifactsPending: Boolean(m.artifactsPending),
      ...(m.content !== undefined ? { content: preGuardTextField(m.content) ?? '' } : {}),
      ...(m.progress !== undefined ? { progress: preGuardTextField(m.progress) ?? '' } : {}),
      ...(m.error !== undefined ? { error: preGuardTextField(m.error) ?? '' } : {}),
      ...(m.artifacts !== undefined
        ? {
            artifacts: Array.isArray(m.artifacts)
              ? m.artifacts.map(sanitizeArtifactInput).filter(Boolean)
              : [],
          }
        : {}),
      ...(m.sources !== undefined ? { sources: sanitizeObjectArray(m.sources).map(preGuardSourceInput) } : {}),
      ...(m.tools !== undefined
        ? {
            tools: sanitizeObjectArray(m.tools).map(t => {
              const labelText = typeof t.label === 'string' ? t.label : (t.label != null ? safeString(t.label) : '')
              return {
                ...t,
                ...(t.id !== undefined ? { id: safeString(t.id) } : {}),
                ...(t.status !== undefined ? { status: safeString(t.status) } : {}),
                label: labelText
                  ? preGuardPublicText(labelText)
                  : (typeof t.name === 'string' && KNOWN_PUBLIC_TOOLS.has(t.name) ? undefined : '查询资料'),
                ...(t.summary !== undefined ? { summary: preGuardTextField(t.summary) ?? '' } : {}),
              }
            }),
          }
        : {}),
      ...(m.activity !== undefined
        ? {
            activity: sanitizeObjectArray(m.activity).map(a => ({
              ...a,
              ...(a.id !== undefined ? { id: safeString(a.id) } : {}),
              ...(a.label !== undefined ? { label: preGuardTextField(a.label) ?? '' } : {}),
              ...(a.count !== undefined ? { count: safeNumber(a.count) } : {}),
            })),
          }
        : {}),
      ...(m.files !== undefined
        ? {
            files: sanitizeObjectArray(m.files).map(f => ({
              id: f.id != null ? safeString(f.id) : undefined,
              name: safeString(f.name),
              format: safeString(f.format),
              depth: safeNumber(f.depth),
              count: safeNumber(f.count),
              createdAt: safeString(f.createdAt),
            })),
          }
        : {}),
    }))
  const safeAll = publicMessages(sanitizedMessages)
  let selected = safeAll
  if (messageId) {
    const idx = safeAll.findIndex(m => m.id === messageId)
    if (idx < 0) throw new Error('未找到指定的回复消息')
    const target = safeAll[idx]
    let prevUser = null
    for (let i = idx - 1; i >= 0; i -= 1) {
      if (safeAll[i]?.role === 'user') {
        prevUser = safeAll[i]
        break
      }
    }
    selected = prevUser ? [prevUser, target] : [target]
  } else {
    selected = safeAll.filter(
      m => m.role === 'user' || ['complete', 'running', 'canceled', 'error'].includes(m.status) || m.content || m.artifacts?.length,
    )
  }

  const docTitle = safeString(rawTitle) || safeString(chat.title) || (messageId ? '北极星单条回复导出' : '北极星对话记录')
  const sections = []
  const tables = []
  const summaryRows = []
  const allSources = []
  let questionNum = 0

  selected.forEach((msg, idx) => {
    const roleLabel = msg.role === 'user' ? '我的提问' : '北极星 Polaris 回答'
    const createdRaw = typeof msg.createdAt === 'string' || typeof msg.createdAt === 'number' || msg.createdAt instanceof Date
      ? msg.createdAt
      : null
    const createdDate = createdRaw != null ? new Date(createdRaw) : null
    const timeLabel = createdDate && !Number.isNaN(createdDate.getTime())
      ? createdDate.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
      : ''
    const cleanContent = sanitizeText(msg.content || '')
    const artifacts = (msg.artifacts || [])
      .filter(a => a && Array.isArray(a.columns) && a.columns.length > 0 && Array.isArray(a.rows))
      .map(a => stripPrivateNoteColumnsFromArtifact(publicArtifact({ ...a, type: 'table' }), showNotes))
      .filter(Boolean)

    if (msg.sources?.length) allSources.push(...msg.sources)
    const artifactTables = []
    for (const a of artifacts) {
      if (a.sources?.length) allSources.push(...a.sources)
      const aTitle = safeString(a.title)
      const aDesc = safeString(a.description)
      const artTitle = aTitle || `附带数据表 ${tables.length + 1}`
      const tableObj = {
        sheetName: aTitle || `数据表 ${tables.length + 1}`,
        title: artTitle,
        description: aDesc,
        columns: a.columns,
        rows: a.rows,
      }
      tables.push(tableObj)
      artifactTables.push({ artifact: a, tableObj, artTitle, aDesc })
    }

    const statusNote = msg.role === 'assistant' && msg.status && msg.status !== 'complete'
      ? (msg.status === 'running'
        ? '生成中（尚未完成）'
        : msg.status === 'canceled'
          ? '已停止（以下为中断前已生成内容）'
          : `生成中断（${sanitizeText(msg.error || '') || '未完成'}）`)
      : ''
    const statusLabel = msg.role === 'user' ? '已发送' : (statusNote || '已完成')

    summaryRows.push({
      turn: idx + 1,
      role: roleLabel,
      status: statusLabel,
      time: timeLabel || '—',
      content: (statusNote ? `【${statusNote}】` : '') + (cleanContent || (artifacts.length ? `生成 ${artifacts.length} 张数据表` : '—')),
      artifact_count: artifacts.length,
    })

    if (msg.role === 'user') {
      questionNum += 1
      sections.push({
        heading: `提问 #${questionNum}`,
        level: 2,
        callout: { title: timeLabel ? `提问 · ${timeLabel}` : '提问', text: cleanContent, tone: 'note' },
      })
    } else {
      const parsed = markdownBlocksToSectionsAndTables(cleanContent, '回答正文')
      const statusCallout = statusNote
        ? { title: '本条状态提示', text: statusNote, tone: msg.status === 'error' ? 'bad' : 'note' }
        : null
      if (parsed.sections.length) {
        sections.push({
          heading: timeLabel ? `${roleLabel}（${timeLabel}）` : roleLabel,
          level: 2,
          ...(statusCallout ? { callout: statusCallout } : {}),
          paragraphs: [],
          bullets: [],
        })
        for (const sub of parsed.sections) {
          sections.push({ ...sub, level: 3 })
        }
        for (const t of parsed.tables) tables.push(t)
      } else if (cleanContent || statusCallout) {
        sections.push({
          heading: timeLabel ? `${roleLabel}（${timeLabel}）` : roleLabel,
          level: 2,
          ...(statusCallout ? { callout: statusCallout } : {}),
          paragraphs: cleanContent ? [cleanContent] : [],
        })
      }
      for (const { tableObj, artTitle, aDesc } of artifactTables) {
        sections.push({
          heading: artTitle,
          level: 3,
          paragraphs: aDesc ? [aDesc] : [],
          tables: [tableObj],
        })
      }
    }
  })

  const orderedTables = [
    {
      sheetName: '对话摘要',
      title: `${docTitle} · 对话内容摘要`,
      description: `共 ${selected.length} 条消息`,
      excelOnly: true,
      isNarrativeOverview: true,
      columns: [
        { key: 'turn', label: '序号', type: 'number' },
        { key: 'role', label: '角色', type: 'string' },
        { key: 'status', label: '状态', type: 'string' },
        { key: 'time', label: '时间', type: 'string' },
        { key: 'content', label: '消息内容', type: 'string' },
        { key: 'artifact_count', label: '附带表数', type: 'number' },
      ],
      rows: summaryRows,
    },
    ...tables,
  ]

  const sources = dedupeSources(allSources)

  return normalizeExportDocument({
    title: docTitle,
    subtitle: `${todayShanghai()} · 北极星 Polaris · ${selected.length} 条对话记录`,
    kind: 'chat',
    summaryCards: [
      { label: '消息条数', value: `${selected.length} 条` },
      { label: '附带数据表', value: `${tables.length} 张` },
      { label: '参考来源', value: `${sources.length} 项` },
    ],
    sections,
    tables: orderedTables,
    sources,
  })
}

export function buildCustomDocument(options = {}) {
  const safeOpts = isPlainObject(options) ? options : {}
  const {
    title: rawTitle = '北极星 Polaris 专题报告',
    content = '',
    tables = [],
    sources = [],
    subtitle: rawSubtitle,
    summaryCards = [],
    filtersApplied = [],
  } = safeOpts
  const title = safeString(rawTitle) || '北极星 Polaris 专题报告'
  const subtitle = safeString(rawSubtitle)
  const safeContent = sanitizeText(safeString(content))
  const parsed = markdownBlocksToSectionsAndTables(safeContent, title)
  const tableInput = Array.isArray(tables)
    ? tables
    : (isPlainObject(tables) ? [tables] : [])
  const normalizedPassedTables = tableInput
    .filter(isPlainObject)
    .map(t => {
      if (Array.isArray(t.columns) && t.columns.length > 0) {
        return Array.isArray(t.rows) ? { ...t, rows: sanitizeObjectArray(t.rows) } : { ...t, rows: [] }
      }
      if (!Array.isArray(t.rows) || !t.rows.length) return null
      const cleanRows = sanitizeObjectArray(t.rows)
      if (!cleanRows.length) return null
      const keys = [...new Set(cleanRows.flatMap(r => Object.keys(r)))]
        .filter(k => k && !isInternalField(k))
      if (!keys.length) return null
      const inferredColumns = keys.map(key => ({
        key,
        label: ownLookup(fieldLabels, key, key),
        type: cleanRows.every(r => !r || !Object.hasOwn(r, key) || r[key] == null || (typeof r[key] === 'number' && Number.isFinite(r[key]))) ? 'number' : 'string',
      }))
      return { ...t, columns: inferredColumns, rows: cleanRows }
    })
    .filter(Boolean)

  const combinedTables = [...normalizedPassedTables, ...parsed.tables]
  const deduped = dedupeSources([
    ...sanitizeObjectArray(sources),
    ...normalizedPassedTables.flatMap(t => sanitizeObjectArray(t.sources)),
  ])

  const safeSummaryCards = Array.isArray(summaryCards) ? summaryCards.filter(isPlainObject) : []
  const safeFilters = Array.isArray(filtersApplied) ? filtersApplied : []
  const cards = safeSummaryCards.length
    ? safeSummaryCards
    : [
        { label: '章节数量', value: `${parsed.sections.length || 1} 节` },
        { label: '附带表格', value: `${combinedTables.length} 张` },
        { label: '参考来源', value: `${deduped.length} 项` },
      ]

  return normalizeExportDocument({
    title,
    subtitle: subtitle || `${todayShanghai()} · 北极星 Polaris`,
    kind: 'document',
    summaryCards: cards,
    filtersApplied: safeFilters,
    sections: parsed.sections,
    tables: combinedTables,
    sources: deduped,
  })
}
