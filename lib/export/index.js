import { columnLabel, formatCsvField, internalColumn } from '../formatting.js'
import {
  PRESET_META,
  buildArtifactDocument,
  buildChatDocument,
  buildComparisonDocument,
  buildCustomDocument,
  buildDossierDocument,
  buildFromMentors,
  buildInsights,
  resolvePresetFilter,
} from './builders.js'
import { renderHtml } from './html.js'
import { renderMarkdown } from './markdown.js'
import { renderTxt } from './txt.js'
import {
  findBrowserExecutable,
  findSystemCjkFont,
  resolveFontFace,
} from './pdf-env.js'
import {
  createExportDocument,
  formatCell,
  normalizeExportDocument,
  radarSvg,
  safeString,
  sanitizeExportFilename,
  sanitizeFilename,
  sanitizeSheetName,
  sanitizeSvg,
  sanitizeText,
  sanitizeTitleText,
  stripInlineMarkdown,
} from './model.js'
import {
  exportChatInWorker,
  exportDocumentInWorker,
  exportMentorsInWorker,
  renderHtmlInWorker,
  shouldOffloadExport,
  shouldOffloadHtmlForPdf,
} from './worker-runner.js'

export const EXPORT_FORMATS = ['xlsx', 'pdf', 'docx', 'md', 'txt', 'html', 'csv']

export const MIME_TYPES = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown;charset=utf-8',
  txt: 'text/plain;charset=utf-8',
  html: 'text/html;charset=utf-8',
  csv: 'text/csv;charset=utf-8',
}

let excelModPromise = null
let docxModPromise = null
let pdfModPromise = null
const loadExcel = () => (excelModPromise ??= import('./excel.js'))
const loadDocx = () => (docxModPromise ??= import('./docx.js'))
const loadPdf = () => (pdfModPromise ??= import('./pdf.js'))

export async function renderExcel(docInput, options = {}) {
  return (await loadExcel()).renderExcel(docInput, options)
}

export async function renderDocx(docInput, options = {}) {
  return (await loadDocx()).renderDocx(docInput, options)
}

export async function renderPdf(docInput, options = {}) {
  return (await loadPdf()).renderPdf(docInput, options)
}

export function renderCsv(docInput, options = {}) {
  const doc = options?._alreadyNormalized ? docInput : normalizeExportDocument(docInput)
  const fallbackTable = doc.tables[0] || doc.sections.flatMap(sec => sec.tables || []).find(t => t && t.columns?.length)
  if (fallbackTable) {
    const table = fallbackTable
    const visibleColumns = table.columns.filter(col => !internalColumn(col))
    const headerLine = visibleColumns
      .map(col => formatCsvField(stripInlineMarkdown(columnLabel(col))))
      .join(',')
    const rowLines = table.rows.map(row =>
      visibleColumns
        .map(col => {
          const rawVal = row && Object.hasOwn(row, col.key) ? row[col.key] : null
          if (rawVal == null) return formatCsvField(null)
          if (typeof rawVal === 'number') return formatCsvField(rawVal)
          if (Array.isArray(rawVal)) {
            const joined = rawVal
              .map(v => (typeof v === 'string' ? v : safeString(v)))
              .filter(Boolean)
              .join('、')
            return formatCsvField(formatCell(joined, col))
          }
          return formatCsvField(formatCell(rawVal, col))
        })
        .join(','),
    )
    return `\uFEFF${[headerLine, ...rowLines].join('\r\n')}`
  }
  const rows = [
    ...doc.summaryCards.map(c => ({ item: c.label, content: c.value })),
    ...doc.sections.flatMap(sec => [
      ...(sec.kvPairs || []).map(kv => ({ item: kv.label, content: kv.value })),
      ...(sec.paragraphs || []).map(p => ({ item: sec.heading || '正文', content: p })),
      ...(sec.bullets || []).map(b => ({ item: sec.heading || '要点', content: b })),
    ]),
  ]
  const finalRows = rows.length ? rows : [{ item: '标题', content: doc.title }]
  const headerLine = [formatCsvField('项目'), formatCsvField('内容')].join(',')
  const rowLines = finalRows.map(r => [
    formatCsvField(formatCell(r.item, { key: 'item', type: 'string' })),
    formatCsvField(formatCell(r.content, { key: 'content', type: 'string' })),
  ].join(','))
  return `\uFEFF${[headerLine, ...rowLines].join('\r\n')}`
}

export async function exportMentorsPayload(builderArgs, format = 'xlsx', options = {}) {
  const ext = safeString(format).toLowerCase().trim()
  if (!EXPORT_FORMATS.includes(ext)) {
    throw new Error(`不支持的导出格式：${ext || safeString(format) || '空'}（支持 ${EXPORT_FORMATS.join(' / ')}）`)
  }
  const safeOptions = options && typeof options === 'object' && !Array.isArray(options) ? options : {}
  const rowCount = Array.isArray(builderArgs?.rows) ? builderArgs.rows.length : 0
  if (safeOptions.offload && !safeOptions.inWorker && rowCount >= 50) {
    const isElectronPdf = ext === 'pdf' && safeOptions.engine !== 'pdfkit' && typeof globalThis.__polarisPrintHtmlToPdf === 'function'
    if (isElectronPdf) {
      const pre = await exportMentorsInWorker(builderArgs, 'html_only', safeOptions, () => {
        const doc = buildFromMentors(builderArgs)
        return { html: renderHtml(doc, { _alreadyNormalized: true }), title: doc.title }
      })
      const rawFilename = safeString(safeOptions.filename)
      const baseName = rawFilename
        ? sanitizeExportFilename(rawFilename, '北极星导出')
        : sanitizeFilename(stripInlineMarkdown(pre.title) || '北极星导出')
      const filename = baseName.toLowerCase().endsWith('.pdf') ? baseName : `${baseName}.pdf`
      const body = await renderPdf(null, {
        ...safeOptions,
        preRenderedHtml: pre.html,
        preRenderedTitle: stripInlineMarkdown(pre.title),
        resolveDocument: () => buildFromMentors(builderArgs),
      })
      return { body, type: MIME_TYPES.pdf, extension: 'pdf', filename, binary: true }
    }
    return exportMentorsInWorker(builderArgs, ext, safeOptions, () => {
      const doc = buildFromMentors(builderArgs)
      return exportDocument(doc, ext, { ...safeOptions, offload: false, inWorker: true, _alreadyNormalized: true })
    })
  }
  const doc = buildFromMentors(builderArgs)
  return exportDocument(doc, ext, { ...safeOptions, _alreadyNormalized: true })
}

export async function exportChatPayload(builderArgs, format = 'xlsx', options = {}) {
  const ext = safeString(format).toLowerCase().trim()
  if (!EXPORT_FORMATS.includes(ext)) {
    throw new Error(`不支持的导出格式：${ext || safeString(format) || '空'}（支持 ${EXPORT_FORMATS.join(' / ')}）`)
  }
  const safeOptions = options && typeof options === 'object' && !Array.isArray(options) ? options : {}
  const messages = Array.isArray(builderArgs?.chat?.messages) ? builderArgs.chat.messages : []
  const shouldOffload = Boolean(
    safeOptions.offload &&
    !safeOptions.inWorker &&
    (messages.length >= 16 || messages.reduce((sum, m) => sum + (m?.content?.length || 0) + (m?.artifacts?.length || 0) * 600, 0) >= 24000),
  )
  if (shouldOffload) {
    const isElectronPdf = ext === 'pdf' && safeOptions.engine !== 'pdfkit' && typeof globalThis.__polarisPrintHtmlToPdf === 'function'
    if (isElectronPdf) {
      const pre = await exportChatInWorker(builderArgs, 'html_only', safeOptions, () => {
        const doc = buildChatDocument(builderArgs)
        return { html: renderHtml(doc, { _alreadyNormalized: true }), title: doc.title }
      })
      const rawFilename = safeString(safeOptions.filename)
      const baseName = rawFilename
        ? sanitizeExportFilename(rawFilename, '北极星导出')
        : sanitizeFilename(stripInlineMarkdown(pre.title) || '北极星导出')
      const filename = baseName.toLowerCase().endsWith('.pdf') ? baseName : `${baseName}.pdf`
      const body = await renderPdf(null, {
        ...safeOptions,
        preRenderedHtml: pre.html,
        preRenderedTitle: stripInlineMarkdown(pre.title),
        resolveDocument: () => buildChatDocument(builderArgs),
      })
      return { body, type: MIME_TYPES.pdf, extension: 'pdf', filename, binary: true }
    }
    return exportChatInWorker(builderArgs, ext, safeOptions, () => {
      const doc = buildChatDocument(builderArgs)
      return exportDocument(doc, ext, { ...safeOptions, offload: false, inWorker: true, _alreadyNormalized: true })
    })
  }
  const doc = buildChatDocument(builderArgs)
  return exportDocument(doc, ext, { ...safeOptions, _alreadyNormalized: true })
}

export async function exportDocument(docInput, format = 'xlsx', options = {}) {
  const ext = safeString(format).toLowerCase().trim()
  if (!EXPORT_FORMATS.includes(ext)) {
    throw new Error(`不支持的导出格式：${ext || safeString(format) || '空'}（支持 ${EXPORT_FORMATS.join(' / ')}）`)
  }

  const safeOptions = options && typeof options === 'object' && !Array.isArray(options) ? options : {}
  if (safeOptions.signal?.aborted) {
    throw (safeOptions.signal.reason instanceof Error ? safeOptions.signal.reason : new Error('已取消导出'))
  }
  if (safeOptions.offload && ext === 'pdf' && shouldOffloadHtmlForPdf(docInput, safeOptions)) {
    const pre = await renderHtmlInWorker(docInput, safeOptions, () => {
      const normalized = safeOptions._alreadyNormalized ? docInput : normalizeExportDocument(docInput)
      return { html: renderHtml(normalized, { ...safeOptions, _alreadyNormalized: true }), title: normalized.title }
    })
    const rawFilename = safeString(safeOptions.filename)
    const baseName = rawFilename
      ? sanitizeExportFilename(rawFilename, '北极星导出')
      : sanitizeFilename(stripInlineMarkdown(pre.title) || '北极星导出')
    const filename = baseName.toLowerCase().endsWith('.pdf') ? baseName : `${baseName}.pdf`
    const body = await renderPdf(docInput, {
      ...safeOptions,
      preRenderedHtml: pre.html,
      preRenderedTitle: stripInlineMarkdown(pre.title),
    })
    return { body, type: MIME_TYPES.pdf, extension: 'pdf', filename, binary: true }
  }
  if (safeOptions.offload && shouldOffloadExport(docInput, ext, safeOptions)) {
    return exportDocumentInWorker(docInput, ext, safeOptions, () => exportDocument(docInput, ext, { ...safeOptions, offload: false, inWorker: true }))
  }
  const doc = safeOptions._alreadyNormalized ? docInput : normalizeExportDocument(docInput)
  const renderOpts = { ...safeOptions, _alreadyNormalized: true }
  const rawFilename = safeString(safeOptions.filename)
  const baseName = rawFilename
    ? sanitizeExportFilename(rawFilename, '北极星导出')
    : sanitizeFilename(stripInlineMarkdown(doc.title) || '北极星导出')
  const filename = baseName.toLowerCase().endsWith(`.${ext}`) ? baseName : `${baseName}.${ext}`
  const type = MIME_TYPES[ext]

  let body
  let binary = false
  if (ext === 'xlsx') {
    body = await renderExcel(doc, renderOpts)
    binary = true
  } else if (ext === 'pdf') {
    body = await renderPdf(doc, renderOpts)
    binary = true
  } else if (ext === 'docx') {
    body = await renderDocx(doc, renderOpts)
    binary = true
  } else if (ext === 'html') {
    body = renderHtml(doc, renderOpts)
  } else if (ext === 'md') {
    body = renderMarkdown(doc, renderOpts)
  } else if (ext === 'txt') {
    body = renderTxt(doc, renderOpts)
  } else {
    body = renderCsv(doc, renderOpts)
  }

  return {
    body,
    type,
    extension: ext,
    filename,
    binary,
  }
}

export {
  PRESET_META,
  buildArtifactDocument,
  buildChatDocument,
  buildComparisonDocument,
  buildCustomDocument,
  buildDossierDocument,
  buildFromMentors,
  buildInsights,
  createExportDocument,
  findBrowserExecutable,
  findSystemCjkFont,
  formatCell,
  normalizeExportDocument,
  radarSvg,
  renderHtml,
  renderMarkdown,
  renderTxt,
  resolveFontFace,
  resolvePresetFilter,
  sanitizeExportFilename,
  sanitizeFilename,
  sanitizeSheetName,
  sanitizeSvg,
  sanitizeText,
  sanitizeTitleText,
}
