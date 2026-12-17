import fsp from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  PRESET_META,
  buildArtifactDocument,
  buildComparisonDocument,
  buildCustomDocument,
  buildDossierDocument,
  buildInsights,
  exportChatPayload,
  exportDocument,
  exportMentorsPayload,
  resolvePresetFilter,
} from '../lib/export/index.js'
import { stripPrivateNoteColumnsFromArtifact } from '../lib/export/shared.js'
import { MENTOR_FILTER_MAP } from '../lib/mentor-filters.js'
import { matchScore } from '../lib/match.js'
import { fieldLabels, mentorComparisonFields } from '../lib/fields.js'
import { publicMessages, publicSource } from '../lib/presentation.js'
import { sanitizeFilename } from '../lib/formatting.js'
import { KNOWN_MENTOR_COLUMNS, isMentorSchemaTable, resolveMentorSelector } from '../lib/mentor-directory.js'
import { renameWithRetryAsync } from '../lib/fs-utils.js'
import {
  exportToolDefinition,
  validateExportAction,
  validateExportArgs,
} from './export-tool-def.js'

export { exportToolDefinition, validateExportAction }

export function buildWorkspaceReportExportPayload(input = {}, { forTool = false } = {}) {
  const hasExplicitKeys = Array.isArray(input.keys)
  const hasExplicitMentors = Array.isArray(input.mentors)
  const hasKeys = hasExplicitKeys && input.keys.length > 0
  const hasMentors = hasExplicitMentors && input.mentors.length > 0
  const hasFrom = typeof input.from === 'string' && input.from.trim().length > 0
  const explicit = hasExplicitKeys || hasExplicitMentors || hasFrom
  const scope = input.scope === 'library' ? 'library' : 'comparison'
  const payload = {
    format: input.format,
    kind: scope === 'library' ? (explicit ? 'mentors' : 'preset') : 'comparison',
    scope,
    ...(scope === 'library' && !explicit ? { preset: 'library' } : {}),
    ...(hasFrom ? { from: input.from.trim() } : {}),
    ...(hasExplicitMentors ? { mentors: input.mentors } : {}),
    ...(Array.isArray(input.fields) && input.fields.length ? { fields: input.fields } : {}),
    ...(input.name ? { name: input.name } : {}),
    ...(input.include_notes !== undefined ? { include_notes: input.include_notes } : {}),
  }
  if (!forTool) {
    if (input.snapshot) payload.snapshot = input.snapshot
    if (hasExplicitKeys) payload.keys = input.keys
    if (input.title || !payload.name) payload.title = input.title || (scope === 'library' ? '导师候选库' : '导师对比报告')
  }
  return payload
}

function normalizeText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function collectSourcesForRows(rows, data) {
  const allSources = Array.isArray(data?.sources) ? data.sources : []
  if (!allSources.length) return []
  const ids = new Set()
  for (const row of rows || []) {
    for (const id of row?.source_ids || []) {
      if (id) ids.add(id)
    }
    for (const src of row?.sources || []) {
      if (src?.id) ids.add(src.id)
    }
  }
  return allSources.filter(s => ids.has(s.id)).map(publicSource)
}

function filterLabelList({ filters = [], colleges = [], query = '' } = {}) {
  const labels = []
  for (const id of filters || []) {
    const def = MENTOR_FILTER_MAP.get(id)
    labels.push(def ? def.label : id)
  }
  for (const c of colleges || []) {
    if (c) labels.push(String(c))
  }
  if (normalizeText(query)) {
    labels.push(`关键词：${normalizeText(query)}`)
  }
  return labels
}

const EXTRA_SUPPORTED_MENTOR_FIELDS = new Set([
  'match_score', 'contact_email', 'email', 'homepage', 'url',
  'score_first_min', 'exam_ratio', 'recommended_ratio', 'personal_note',
])

function validateRequestedMentorFields(fields, rows) {
  if (!Array.isArray(fields) || !fields.length) return
  const unsupported = fields.filter(key => {
    if (typeof key !== 'string' || !key) return true
    if (['__proto__', 'constructor', 'prototype'].includes(key)) return false
    if (KNOWN_MENTOR_COLUMNS.has(key) || Object.hasOwn(fieldLabels, key) || EXTRA_SUPPORTED_MENTOR_FIELDS.has(key)) return false
    return !rows.some(r => r && typeof r === 'object' && Object.hasOwn(r, key))
  })
  if (unsupported.length) {
    throw new Error(`不支持的导出字段：${unsupported.join('、')}`)
  }
}

function describeSelector(sel) {
  if (typeof sel === 'string') return sel
  if (sel && typeof sel === 'object') {
    return sel.name || sel.mentor_name || sel.key || sel.mentor_id || JSON.stringify(sel)
  }
  return String(sel)
}

function resolveMentorEntry(selector, insightState, workbench, data, { allowAmbiguous = false } = {}) {
  const hit = resolveMentorSelector(selector, insightState, { allowAmbiguous, data })
  if (hit) return hit
  if (workbench && selector && typeof selector === 'object' && (selector.key || selector.mentor_id)) {
    try {
      const detail = workbench.detail(selector.key || selector.mentor_id)
      if (detail) return detail
    } catch {}
  }
  return null
}

function resolveExplicitSelectors(selectors, insightState, workbench, data, { hydrateDetail = false } = {}) {
  if (!Array.isArray(selectors) || selectors.length === 0) {
    throw new Error('请至少指定 1 位导师')
  }
  const resolved = []
  for (const sel of selectors) {
    const hit = resolveMentorEntry(sel, insightState, workbench, data)
    if (!hit) {
      throw new Error(`未找到指定导师：${describeSelector(sel)}`)
    }
    if (hydrateDetail && workbench && hit.key) {
      try {
        resolved.push({ ...hit, ...workbench.detail(hit.key) })
        continue
      } catch {}
    }
    resolved.push(hit)
  }
  return resolved
}

function inferKind(input, runtime) {
  if (input.kind) return input.kind
  if (input.preset) return 'preset'
  if (input.artifacts || input.artifact || input.artifactId) return 'artifact'
  if (input.chatId || input.chat) return 'chat'
  if (input.snapshot || input.scope === 'comparison') return 'comparison'
  if (input.content || input.tables) return 'custom'
  if (input.from) {
    const refTable = runtime?.tables?.[input.from]
    if (!refTable) return 'from_ref'
    return isMentorSchemaTable(refTable) ? 'mentors' : 'artifact'
  }
  if (Array.isArray(input.keys) || Array.isArray(input.mentors)) return 'mentors'
  if (input.scope === 'library') return 'preset'
  if (Array.isArray(input.filters) || Array.isArray(input.colleges) || normalizeText(input.query)) return 'mentors'
  return 'preset'
}

export function createExportService({ store, getData, getWorkbench, getProfile } = {}) {
  let cachedDataRef = null
  let cachedInsights = null

  function getInsightState() {
    const data = getData?.()
    if (!data) throw new Error('数据尚未就绪')
    if (data !== cachedDataRef || !cachedInsights) {
      cachedInsights = buildInsights(data)
      cachedDataRef = data
    }
    return { data, insightState: cachedInsights }
  }

  const exportsDir = () => path.join(store.dir, 'exports')
  let pruneRunning = false

  async function writeFileAtomicAsync(filePath, content) {
    const dir = path.dirname(filePath)
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 })
    const tmp = `${filePath}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`
    try {
      await fsp.writeFile(tmp, content, { mode: 0o600 })
      await renameWithRetryAsync(tmp, filePath)
    } catch (error) {
      await fsp.rm(tmp, { force: true }).catch(() => {})
      throw error
    }
  }

  async function pruneOldExports(maxEntries = 120) {
    if (pruneRunning) return
    pruneRunning = true
    try {
      const dir = exportsDir()
      let names
      try {
        names = await fsp.readdir(dir)
      } catch {
        return
      }
      const metaNames = names.filter(name => name.endsWith('.meta.json'))
      if (metaNames.length <= maxEntries) return
      const metas = (await Promise.all(
        metaNames.map(async name => {
          const full = path.join(dir, name)
          try {
            const stat = await fsp.stat(full)
            return { name, full, mtimeMs: stat.mtimeMs }
          } catch {
            return null
          }
        }),
      ))
        .filter(Boolean)
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
      if (metas.length <= maxEntries) return
      for (const stale of metas.slice(maxEntries)) {
        try {
          const meta = JSON.parse(await fsp.readFile(stale.full, 'utf8'))
          if (meta?.id && meta?.format) {
            await fsp.rm(path.join(dir, `${meta.id}.${meta.format}`), { force: true })
          }
        } catch {}
        await fsp.rm(stale.full, { force: true }).catch(() => {})
      }
    } catch {
      // Background pruning is best-effort.
    } finally {
      pruneRunning = false
    }
  }

  async function saveExport({ body, type, extension, filename, count = null, kind = 'export', title = '' }) {
    const id = randomUUID()
    const cleanName = sanitizeFilename(filename || `北极星导出.${extension}`, `北极星导出.${extension}`)
    const finalName = cleanName.toLowerCase().endsWith(`.${extension}`) ? cleanName : `${cleanName}.${extension}`
    const dataFile = path.join(exportsDir(), `${id}.${extension}`)
    const metaFile = path.join(exportsDir(), `${id}.meta.json`)
    const size = Buffer.isBuffer(body) ? body.length : Buffer.byteLength(String(body ?? ''), 'utf8')
    const meta = {
      id,
      name: finalName,
      format: extension,
      type,
      size,
      count: Number.isFinite(count) ? count : undefined,
      kind,
      title: title || finalName,
      url: `/api/exports/${id}`,
      createdAt: new Date().toISOString(),
    }
    await writeFileAtomicAsync(dataFile, body)
    await writeFileAtomicAsync(metaFile, JSON.stringify(meta, null, 2))
    void pruneOldExports()
    return meta
  }

  async function getExport(id) {
    if (!/^[\w-]+$/.test(String(id || ''))) {
      throw new Error('导出文件不存在')
    }
    const metaFile = path.join(exportsDir(), `${id}.meta.json`)
    let metaRaw
    try {
      metaRaw = await fsp.readFile(metaFile, 'utf8')
    } catch {
      throw new Error('导出文件不存在')
    }
    const meta = JSON.parse(metaRaw)
    const dataFile = path.join(exportsDir(), `${id}.${meta.format}`)
    let body
    try {
      body = ['xlsx', 'pdf', 'docx'].includes(meta.format)
        ? await fsp.readFile(dataFile)
        : await fsp.readFile(dataFile, 'utf8')
    } catch {
      throw new Error('导出文件已失效或被清理')
    }
    return { ...meta, body }
  }

  function resolveRefTable(refId, runtime) {
    const table = runtime?.tables?.[refId]
    if (!table) {
      throw new Error(`找不到查询结果引用 ${refId}，请先重新查询后再导出`)
    }
    return table
  }

  function resolveStoredArtifacts(input) {
    if (input.chatId && store) {
      const chat = store.get(input.chatId)
      if (!chat) throw new Error('对话不存在或已移入回收站')
      const safeMsgs = publicMessages(chat.messages || [])
      const targetMsg = input.messageId
        ? safeMsgs.find(m => m.id === input.messageId)
        : safeMsgs.findLast(m => m.artifacts?.length)
      if (!targetMsg) throw new Error('未找到对应的回答记录')
      const msgArtifacts = targetMsg.artifacts || []
      if (input.artifactId) {
        const hit = msgArtifacts.find(a => a.id === input.artifactId)
        if (!hit) throw new Error('未找到指定的图表或结果表')
        return [hit]
      }
      if (msgArtifacts.length) return msgArtifacts
    }
    return input.artifacts || (input.artifact ? [input.artifact] : [])
  }

  async function resolveExport(rawInput = {}, runtime = null, { signal, chat: contextChat = null } = {}) {
    signal?.throwIfAborted()
    const input = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? rawInput : {}
    const format = String(input.format || 'xlsx').toLowerCase().trim()
    validateExportAction({ ...input, format })

    const { data, insightState } = getInsightState()
    if (data?.metadata?.vault_locked) {
      throw new Error('导师加密库当前处于锁定状态，请先解锁后再导出')
    }
    const workbench = getWorkbench?.()
    const wsSnapshot = workbench?.snapshot?.()
    const workspaceItems = wsSnapshot?.items || []
    const profile = getProfile?.() || null
    const includeNotes = input.include_notes ?? input.includeNotes ?? true
    const kind = inferKind(input, runtime)
    const customTitle = normalizeText(input.title || input.name)

    if (input.from && !['artifact', 'mentors', 'comparison', 'from_ref'].includes(kind)) {
      resolveRefTable(input.from, runtime)
    }
    if (kind === 'from_ref') {
      resolveRefTable(input.from, runtime)
    }

    let doc = null
    let mentorsJob = null
    let chatJob = null
    let count = null
    let previewNames = []
    const collectPreviewNames = rows => [...new Set((rows || []).map(r => r?.name || r?.mentor_name || r?.student_name).filter(Boolean))].slice(0, 12)

    if (kind === 'preset') {
      const preset = input.preset || (input.scope === 'library' ? 'library' : 'five_star')
      if (preset === 'comparison') {
        const rows = wsSnapshot?.comparison || []
        if (!rows.length) throw new Error('当前对比名单为空，请先选择要对比的导师')
        count = rows.length
        previewNames = collectPreviewNames(rows)
        doc = buildComparisonDocument({
          rows,
          insights: insightState,
          fields: input.fields || wsSnapshot?.fields || mentorComparisonFields.map(f => f.key),
          goal: wsSnapshot?.goal || '',
          snapshots: wsSnapshot?.snapshots || [],
          includeNotes,
          sources: collectSourcesForRows(rows, data),
          title: customTitle || PRESET_META.comparison.title,
        })
      } else if (preset === 'library') {
        if (!workspaceItems.length) throw new Error('当前候选库为空，请先收藏导师后再导出')
        const rows = workspaceItems.map(item => {
          const insight = insightState.byKey.get(item.key) || null
          try {
            return { ...(insight || {}), ...item, ...workbench.detail(item.key) }
          } catch {
            return { ...(insight || {}), ...item }
          }
        })
        count = rows.length
        mentorsJob = {
          rows,
          insights: insightState,
          title: customTitle || PRESET_META.library.title,
          fields: input.fields,
          includeNotes,
          workspaceItems,
          profile,
          sources: collectSourcesForRows(rows, data),
        }
      } else {
        const filters = Array.isArray(input.filters) ? input.filters : []
        const colleges = Array.isArray(input.colleges) ? input.colleges : []
        const query = normalizeText(input.query)
        const directionMode = input.directionMode || input.direction_mode || 'and'
        const resolved = resolvePresetFilter(preset, {
          allMentors: insightState.list,
          query,
          colleges,
          extraFilters: filters,
          directionMode,
        })
        if (!resolved.mentors.length) throw new Error(`「${resolved.title}」当前匹配 0 位导师`)
        count = resolved.mentors.length
        mentorsJob = {
          rows: resolved.mentors,
          insights: insightState,
          title: customTitle || resolved.title,
          subtitle: resolved.description,
          filtersApplied: filterLabelList({ filters: resolved.filters, colleges, query }),
          fields: input.fields,
          includeNotes,
          workspaceItems,
          profile,
          sources: collectSourcesForRows(resolved.mentors, data),
        }
      }
    } else if (kind === 'mentors') {
      let rows = []
      const filters = Array.isArray(input.filters) ? input.filters : []
      const colleges = Array.isArray(input.colleges) ? input.colleges : []
      const query = normalizeText(input.query)
      const directionMode = input.directionMode || input.direction_mode || 'and'
      let filtersApplied = Array.isArray(input.filtersApplied) ? input.filtersApplied : filterLabelList({ filters, colleges, query })

      if (input.from) {
        const table = resolveRefTable(input.from, runtime)
        const refRows = table.rows || []
        const preserveQueryColumns = !isMentorSchemaTable(table) || (input.kind !== 'mentors' && !input.fields && Array.isArray(table.columns) && table.columns.length > 0)
        if (preserveQueryColumns) {
          if (!refRows.length) throw new Error('查询结果为空，无法导出')
          count = refRows.length
          previewNames = collectPreviewNames(refRows)
          const refArtifact = stripPrivateNoteColumnsFromArtifact({
            id: input.from,
            type: 'table',
            title: customTitle || '查询结果导出',
            columns: table.columns || Object.keys(refRows[0] || {}).map(k => ({ key: k, label: k, type: typeof refRows[0]?.[k] })),
            rows: refRows,
            sources: collectSourcesForRows(refRows, data),
          }, includeNotes)
          doc = buildArtifactDocument({
            artifacts: [refArtifact],
            title: customTitle || '查询结果导出',
          })
        } else {
          rows = refRows.map(row => {
            const hit = resolveMentorEntry({ key: row.key || row.mentor_id, name: row.name || row.mentor_name, college: row.college }, insightState, workbench, data)
            return hit ? { ...hit, ...row } : row
          })
        }
      } else if (Array.isArray(input.keys)) {
        rows = resolveExplicitSelectors(input.keys, insightState, workbench, data)
      } else if (Array.isArray(input.mentors)) {
        rows = resolveExplicitSelectors(input.mentors, insightState, workbench, data)
      } else {
        const resolved = resolvePresetFilter('all', {
          allMentors: insightState.list,
          query,
          colleges,
          extraFilters: filters,
          directionMode,
        })
        rows = resolved.mentors
        if (!filtersApplied.length && resolved.filters.length) {
          filtersApplied = filterLabelList({ filters: resolved.filters, colleges, query })
        }
      }

      if (!doc) {
        if (!rows.length) throw new Error('没有符合条件的导师可导出')
        validateRequestedMentorFields(input.fields, rows)
        count = rows.length
        mentorsJob = {
          rows,
          insights: insightState,
          title: customTitle || '符合条件的导师名单',
          filtersApplied,
          fields: input.fields,
          includeNotes,
          workspaceItems,
          profile,
          sources: collectSourcesForRows(rows, data),
        }
      }
    } else if (kind === 'comparison') {
      let rows = []
      let snapshotItem = null
      if (input.snapshot && workbench) {
        snapshotItem = workbench.getSnapshot(input.snapshot)
        rows = snapshotItem.rows || []
      } else if (input.from) {
        const table = resolveRefTable(input.from, runtime)
        rows = (table.rows || []).map(row => {
          const hit = resolveMentorEntry({ key: row.key || row.mentor_id, name: row.name || row.mentor_name, college: row.college }, insightState, workbench, data)
          if (!hit) return row
          let detailed = hit
          if (workbench && hit.key) {
            try { detailed = { ...hit, ...workbench.detail(hit.key) } } catch {}
          }
          return { ...detailed, ...row }
        })
      } else if (Array.isArray(input.keys)) {
        rows = resolveExplicitSelectors(input.keys, insightState, workbench, data, { hydrateDetail: true })
      } else if (Array.isArray(input.mentors)) {
        rows = resolveExplicitSelectors(input.mentors, insightState, workbench, data, { hydrateDetail: true })
      } else {
        rows = wsSnapshot?.comparison || []
      }
      if (!rows.length) throw new Error('当前没有可导出的对比导师，请先选择至少 1 位导师')
      count = rows.length
      previewNames = collectPreviewNames(rows)
      doc = buildComparisonDocument({
        rows,
        insights: insightState,
        fields: input.fields || snapshotItem?.fields || wsSnapshot?.fields || mentorComparisonFields.map(f => f.key),
        goal: snapshotItem?.goal || wsSnapshot?.goal || '',
        snapshots: wsSnapshot?.snapshots || [],
        conclusion: snapshotItem?.conclusion || '',
        includeNotes,
        sources: collectSourcesForRows(rows, data),
        title: customTitle || snapshotItem?.name || '导师对比分析报告',
      })
    } else if (kind === 'dossier') {
      const firstMentor = Array.isArray(input.mentors) && input.mentors.length ? input.mentors[0] : null
      const target = input.key || input.mentor || firstMentor || { key: input.key, name: input.name, college: input.college }
      const insight = resolveMentorEntry(target, insightState, workbench, data)
      if (!insight) throw new Error('未找到指定导师的档案资料')
      let detail = null
      if (workbench && insight.key) {
        try { detail = workbench.detail(insight.key) } catch {}
      }
      const savedItem = includeNotes ? (workspaceItems.find(item => item.key === insight.key) || null) : null
      const match = profile ? matchScore(insight, profile) : null
      count = 1
      previewNames = collectPreviewNames([insight])
      doc = buildDossierDocument({
        insight,
        detail,
        match,
        fieldOptions: wsSnapshot?.fieldOptions || mentorComparisonFields,
        savedItem,
        includeNotes,
      })
    } else if (kind === 'artifact') {
      let artifacts = []
      if (input.from) {
        const table = resolveRefTable(input.from, runtime)
        const refRows = table.rows || []
        if (!refRows.length) throw new Error('查询结果为空，无法导出')
        artifacts = [{
          id: input.from,
          type: 'table',
          title: customTitle || '查询结果导出',
          columns: table.columns || Object.keys(refRows[0] || {}).map(k => ({ key: k, label: k, type: typeof refRows[0]?.[k] })),
          rows: refRows,
          sources: collectSourcesForRows(refRows, data),
        }]
      } else {
        artifacts = resolveStoredArtifacts(input)
      }
      if (!artifacts.length) throw new Error('没有可导出的推荐或分析结果')
      const finalArtifacts = artifacts.map(item => stripPrivateNoteColumnsFromArtifact(item, includeNotes))
      count = finalArtifacts.reduce((sum, item) => sum + (item?.rows?.length || 0), 0)
      previewNames = collectPreviewNames(finalArtifacts.flatMap(item => item?.rows || []))
      doc = buildArtifactDocument({
        artifacts: finalArtifacts,
        title: customTitle || undefined,
        subtitle: normalizeText(input.subtitle) || undefined,
      })
    } else if (kind === 'chat') {
      let chat = input.chat || (!input.chatId ? contextChat : null)
      if (!chat && input.chatId) {
        chat = store.get(input.chatId)
        if (!chat) throw new Error('对话不存在或已移入回收站')
      }
      if (!chat || !Array.isArray(chat.messages)) throw new Error('缺少可导出的对话内容')
      count = chat.messages.length
      chatJob = {
        chat: { title: chat.title, messages: chat.messages },
        messageId: input.messageId || null,
        title: customTitle || chat.title || undefined,
        includeNotes,
      }
    } else if (kind === 'custom') {
      doc = buildCustomDocument({
        title: customTitle || '北极星 Polaris 专题报告',
        subtitle: normalizeText(input.subtitle) || undefined,
        content: typeof input.content === 'string' ? input.content : '',
        tables: input.tables || [],
        sources: Array.isArray(input.sources) ? input.sources : [],
        summaryCards: Array.isArray(input.summaryCards) ? input.summaryCards : [],
        filtersApplied: Array.isArray(input.filtersApplied) ? input.filtersApplied : [],
      })
    } else {
      throw new Error(`不支持的导出类型：${kind}`)
    }

    signal?.throwIfAborted()
    const exportOpts = {
      filename: input.filename || customTitle || undefined,
      offload: true,
      signal,
    }
    if (mentorsJob) {
      validateRequestedMentorFields(mentorsJob.fields, mentorsJob.rows)
    }
    const canStripInsights = mentorsJob && mentorsJob.rows.length >= 50 && mentorsJob.rows.every(r => Boolean(r && r.fingerprint && r.flags))
    const exported = mentorsJob
      ? await exportMentorsPayload(
          { ...mentorsJob, insights: canStripInsights ? undefined : mentorsJob.insights, matchFn: matchScore },
          format,
          exportOpts,
        )
      : chatJob
        ? await exportChatPayload(chatJob, format, exportOpts)
        : await exportDocument(doc, format, { ...exportOpts, _alreadyNormalized: true })
    signal?.throwIfAborted()
    if (!previewNames.length && mentorsJob?.rows?.length) {
      previewNames = collectPreviewNames(mentorsJob.rows)
    }
    return {
      ...exported,
      count,
      kind,
      title: mentorsJob ? mentorsJob.title : chatJob ? (chatJob.title || '北极星对话记录') : doc.title,
      ...(previewNames.length ? { previewNames } : {}),
    }
  }

  async function executeTool(rawArgs = {}, runtime = null, { signal, chat = null } = {}) {
    signal?.throwIfAborted()
    if (!validateExportArgs(rawArgs)) {
      const rawFmt = String(rawArgs?.format || '').toLowerCase().trim()
      if (rawFmt === 'ppt' || rawFmt === 'pptx') {
        throw new Error('暂不支持导出 PPT/PPTX 格式，请选择 Excel (.xlsx)、PDF (.pdf)、Word (.docx)、Markdown (.md) 或纯文本 (.txt)')
      }
      throw new Error('导出参数无效：' + validateExportArgs.errors.map(err => `${err.instancePath} ${err.message}`).join('；'))
    }
    const resolved = await resolveExport(rawArgs, runtime, { signal, chat })
    signal?.throwIfAborted()
    const saved = await saveExport(resolved)
    return {
      message: `已生成「${saved.name}」可供下载。`,
      file: saved,
      ...(resolved.previewNames?.length ? { items: resolved.previewNames } : {}),
      sources: [],
    }
  }

  return {
    resolveExport,
    saveExport,
    getExport,
    executeTool,
  }
}
