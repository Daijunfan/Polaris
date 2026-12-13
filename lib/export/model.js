import { fieldLabels } from "../fields.js"
import {
  formatDisciplineText,
  publicSource,
  sourceNumber,
} from "../presentation.js"
import {
  columnLabel,
  display,
  formatTableField,
  getNumberFormatter,
  isIdentifierColumn,
  isMissing,
  isStatusColumn,
  numericColumn,
} from "../formatting.js"
import {
  parseInlineMarkdown as parseInlineMarkdownRaw,
  parseMarkdownBlocks,
  stripInlineMarkdown as stripInlineMarkdownRaw,
} from "./markdown-parser.js"
import {
  RADAR_COLORS,
  radarSvg as renderRadarSvg,
  sanitizeSvg,
} from "./svg-sanitize.js"
import {
  cleanText,
  isInternalField,
  preGuardPublicText,
  safeNumber,
  safePublicWebUrl,
  safeString,
  sanitizeExportFilename,
  sanitizeFilename,
  sanitizeSheetName,
  sanitizeText,
  sanitizeTitleText,
  stripInternalTokens,
  todayShanghai,
} from "./sanitize.js"

const NUMERIC_FIELD_KEYS = new Set([
  "rating", "stipend_monthly", "stipend_monthly_min", "stipend_monthly_max",
  "student_count", "exam_count", "recommended_count", "exam_ratio", "recommended_ratio",
  "score_first_min", "score_first_mean", "score_first_median", "score_first_max",
  "year", "score_first", "score_reexam", "score_total", "politics", "foreign_language",
  "subject_one", "subject_two", "rank_first", "rank_first_program", "count",
  "mean", "median", "min", "max", "sum", "p25", "p75", "推荐序", "序号",
  "match_score", "score_reputation", "score_freedom", "score_internship",
  "score_funding", "score_guidance", "score_research",
])
const FRACTIONAL_KEYS = /^(?:score_reexam|score_total|score_first_mean|score_first_median)$/
const MONEY_RANGE_RE = /^\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*[-–—~]\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*$/
const MONEY_SINGLE_RE = /^\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*$/
const DISCIPLINE_FIELDS = new Set([
  "doctoral_evidence", "profile_evidence", "admissions", "directions",
  "personal_directions", "research_areas", "direction_summary",
])

export {
  cleanText, isInternalField, preGuardPublicText, safeNumber, safePublicWebUrl,
  safeString, sanitizeExportFilename, sanitizeFilename, sanitizeSheetName,
  sanitizeText, sanitizeTitleText, stripInternalTokens, todayShanghai,
}

export function dedupeSources(sources = []) {
  if (!Array.isArray(sources)) return []
  const map = new Map()
  const guardSourceText = v => (typeof v === 'string' ? preGuardPublicText(v) : (v != null ? preGuardPublicText(safeString(v)) : v))
  for (const source of sources) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue
    const guardedSource = {
      ...source,
      ...(source.id !== undefined ? { id: safeString(source.id) } : {}),
      ...(source.url !== undefined ? { url: typeof source.url === 'string' ? (safePublicWebUrl(source.url) || '') : undefined } : {}),
      ...(source.title !== undefined ? { title: guardSourceText(source.title) } : {}),
      ...(source.kind !== undefined ? { kind: guardSourceText(source.kind) } : {}),
      ...(source.scope !== undefined ? { scope: guardSourceText(source.scope) } : {}),
      ...(source.publisher !== undefined ? { publisher: guardSourceText(source.publisher) } : {}),
    }
    const pub = publicSource(guardedSource)
    if (!pub || typeof pub !== 'object') continue
    const cleaned = {
      ...pub,
      ...(pub.id != null ? { id: stripInternalTokens(safeString(pub.id)) } : {}),
      title: sanitizeText(pub.title),
      kind: sanitizeText(pub.kind),
      scope: pub.scope ? sanitizeText(pub.scope) : pub.scope,
      ...(pub.publisher ? { publisher: sanitizeText(pub.publisher) } : {}),
      ...(pub.year !== undefined ? { year: safeNumber(pub.year) ?? (safeString(pub.year) || undefined) } : {}),
      ...(pub.published_at !== undefined ? { published_at: safeString(pub.published_at) || undefined } : {}),
      ...(pub.fetched_at !== undefined ? { fetched_at: safeString(pub.fetched_at) || undefined } : {}),
    }
    const key = cleaned.id || cleaned.url || cleaned.title
    if (!key || map.has(key)) continue
    map.set(key, cleaned)
  }
  return [...map.values()]
}

function sanitizeCellValue(value, key, mentorTitle = '', seen = new WeakSet()) {
  if (value == null) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return value
  if (Array.isArray(value)) {
    if (seen.has(value)) return null
    seen.add(value)
    try {
      return value
        .map(item => sanitizeCellValue(item, key, mentorTitle, seen))
        .filter(item => item != null && item !== '')
    } finally {
      seen.delete(value)
    }
  }
  const clean = sanitizeText(safeString(value))
  if (!clean) return null
  const formatted = formatTableField(key, clean, mentorTitle)
  return formatted == null ? null : formatted
}

const ADMISSION_LABELS = { exam: '考研', recommended: '保研' }
const STATUS_LABELS = {
  unique: '可确认归属',
  ambiguous: '归属待确认',
  unmatched: '暂无对应资料',
  unlinked: '暂无成绩记录',
  not_admitted: '未拟录取',
}

function safeColumnForDisplay(col) {
  return {
    key: typeof col?.key === 'string' ? col.key : safeString(col?.key),
    label: typeof col?.label === 'string' ? col.label : safeString(col?.label),
  }
}

function safeStringifyValue(value, seen = new WeakSet()) {
  if (Array.isArray(value)) {
    if (seen.has(value)) return ''
    seen.add(value)
    try {
      return value.map(item => sanitizeText(safeStringifyValue(item, seen))).filter(Boolean).join('、') || '—'
    } finally {
      seen.delete(value)
    }
  }
  return safeString(value)
}

export function formatCell(value, column = {}, seen = new WeakSet()) {
  const col = column && typeof column === 'object' && !Array.isArray(column) ? column : {}
  if (isMissing(value)) return '—'
  const colDesc = safeColumnForDisplay(col)
  const colType = safeString(col.type)
  const colFrac = safeNumber(col.fractionDigits)
  const safeCol = {
    ...colDesc,
    ...(colType ? { type: colType } : {}),
    ...(colFrac != null ? { fractionDigits: colFrac } : {}),
  }
  const isAdmissionCol = /(?:^|_)admission_type$/.test(colDesc.key)
  const isStatusCol = isStatusColumn(colDesc)
  if (typeof value === 'string') {
    const clean = sanitizeText(value)
    if (isMissing(clean)) return '—'
    if (DISCIPLINE_FIELDS.has(colDesc.key)) {
      return formatDisciplineText(clean) || '—'
    }
    if (isAdmissionCol) {
      return Object.hasOwn(ADMISSION_LABELS, clean) ? ADMISSION_LABELS[clean] : clean
    }
    if (colType === 'money') {
      const rangeMatch = clean.match(MONEY_RANGE_RE)
      if (rangeMatch) {
        const fmt = n => getNumberFormatter(0).format(Number(String(n).replaceAll(',', '')))
        return `${fmt(rangeMatch[1])}–${fmt(rangeMatch[2])}`
      }
      const singleMatch = clean.match(MONEY_SINGLE_RE)
      if (singleMatch) {
        return getNumberFormatter(0).format(Number(String(singleMatch[1]).replaceAll(',', '')))
      }
      return clean
    }
    if (isStatusCol) {
      return Object.hasOwn(STATUS_LABELS, clean) ? STATUS_LABELS[clean] : clean
    }
    return display(clean, safeCol)
  }
  if (isAdmissionCol || isStatusCol) {
    if (typeof value === 'boolean') return value ? '是' : '否'
    if (typeof value === 'number') return display(value, safeCol)
    const text = safeStringifyValue(value)
    const clean = Array.isArray(value) ? text : sanitizeText(text)
    if (isMissing(clean)) return '—'
    if (isAdmissionCol) {
      return Object.hasOwn(ADMISSION_LABELS, clean) ? ADMISSION_LABELS[clean] : clean
    }
    return Object.hasOwn(STATUS_LABELS, clean) ? STATUS_LABELS[clean] : clean
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return display(value, safeCol)
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return '—'
    seen.add(value)
    try {
      const joined = value.map(item => formatCell(item, safeCol, seen)).filter(v => v && v !== '—').join('、')
      return joined || '—'
    } finally {
      seen.delete(value)
    }
  }
  const str = safeString(value)
  if (isMissing(str)) return '—'
  const clean = sanitizeText(str)
  if (isMissing(clean)) return '—'
  return formatCell(clean, safeCol, seen)
}

export function normalizeTable(table = {}, options = {}) {
  const tbl = table && typeof table === 'object' && !Array.isArray(table) ? table : {}
  const usedSheetNames = options?.usedSheetNames instanceof Set ? options.usedSheetNames : new Set()
  const rawColumns = Array.isArray(tbl.columns) ? tbl.columns : []
  const columns = rawColumns
    .filter(col => col && typeof col === 'object' && !Array.isArray(col) && typeof col.key === 'string' && col.key && !isInternalField(col))
    .map(col => {
      const ownFieldLabel = Object.hasOwn(fieldLabels, col.key) ? fieldLabels[col.key] : undefined
      const safeLabel = (typeof col.label === 'string' ? col.label : '') || ownFieldLabel || col.key
      const safeType = (typeof col.type === 'string' ? col.type : '') || 'unknown'
      const safeRole = typeof col.role === 'string' ? col.role : ''
      const safeFrac = safeNumber(col.fractionDigits)
      return {
        key: col.key,
        label: sanitizeText(columnLabel({ key: col.key, label: safeLabel, type: safeType })),
        type: safeType,
        ...(safeRole ? { role: safeRole } : {}),
        ...(safeFrac != null ? { fractionDigits: safeFrac } : {}),
      }
    })

  const rawRows = Array.isArray(tbl.rows)
    ? tbl.rows.filter(row => row && typeof row === 'object' && !Array.isArray(row))
    : []
  const rows = rawRows.map(row => {
    const title = safeString(row?.professional_title) || safeString(row?.title)
    const out = {}
    for (const col of columns) {
      const rawVal = row && Object.hasOwn(row, col.key) ? row[col.key] : null
      Object.defineProperty(out, col.key, {
        value: sanitizeCellValue(rawVal, col.key, title),
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    return out
  })

  const enrichedColumns = columns.map(col => {
    const isNumeric = !isIdentifierColumn(col) && (col.type === 'money' || col.type === 'number' || NUMERIC_FIELD_KEYS.has(col.key) || numericColumn(col, rows))
    const vals = rows
      .map(r => (Object.hasOwn(r, col.key) ? r[col.key] : undefined))
      .filter(v => typeof v === 'number' && Number.isFinite(v))
    const hasFraction = vals.some(v => !Number.isInteger(v))
    const fractionDigits = col.fractionDigits ?? (FRACTIONAL_KEYS.test(col.key) ? 2 : hasFraction ? 2 : 0)
    return {
      ...col,
      numeric: isNumeric,
      fractionDigits,
    }
  })

  const title = sanitizeTitleText(safeString(tbl.title) || safeString(tbl.sheetName) || '数据明细')
  const rawSheet = sanitizeTitleText(safeString(tbl.sheetName) || title || '数据表')
  const sheetName = sanitizeSheetName(rawSheet, usedSheetNames)
  return {
    sheetName,
    title,
    description: sanitizeText(safeString(tbl.description)),
    ...(tbl.excelOnly ? { excelOnly: true } : {}),
    ...(tbl.isNarrativeOverview ? { isNarrativeOverview: true } : {}),
    columns: enrichedColumns,
    rows,
  }
}

export function radarSvg(series = [], options = {}) {
  return renderRadarSvg(series, { sanitizeText, ...options })
}

function normalizeSection(section = {}, usedSheetNames, normalizedTables) {
  const sec = section && typeof section === 'object' && !Array.isArray(section) ? section : {}
  const isPlainObj = v => Boolean(v && typeof v === 'object' && !Array.isArray(v))
  const rawSecTables = [
    ...new Set([
      ...(Array.isArray(sec.tables) ? sec.tables.filter(isPlainObj) : []),
      ...(isPlainObj(sec.table) ? [sec.table] : []),
    ]),
  ]
  const seenNorm = new Set()
  const secTables = []
  for (const tbl of rawSecTables) {
    if (!Array.isArray(tbl.columns) || tbl.columns.length === 0) continue
    let norm
    if (normalizedTables.has(tbl)) {
      norm = normalizedTables.get(tbl)
    } else {
      norm = normalizeTable(tbl, { usedSheetNames })
      normalizedTables.set(tbl, norm)
    }
    if (!norm.columns.length) continue
    if (!seenNorm.has(norm)) {
      seenNorm.add(norm)
      secTables.push(norm)
    }
  }

  return {
    heading: sanitizeText(safeString(sec.heading)),
    level: sec.level === 3 ? 3 : 2,
    paragraphs: (Array.isArray(sec.paragraphs) ? sec.paragraphs : []).map(p => sanitizeText(p)).filter(Boolean),
    bullets: (Array.isArray(sec.bullets) ? sec.bullets : []).map(b => sanitizeText(b)).filter(Boolean),
    kvPairs: (Array.isArray(sec.kvPairs) ? sec.kvPairs : [])
      .filter(pair => isPlainObj(pair) && pair.label != null && pair.label !== '')
      .map(pair => ({
        label: sanitizeText(pair.label),
        value: pair.value == null || pair.value === '' ? '—' : sanitizeText(pair.value),
      }))
      .filter(pair => pair.label),
    badges: (Array.isArray(sec.badges) ? sec.badges : [])
      .filter(b => isPlainObj(b) && b.label != null && b.label !== '')
      .map(b => ({
        label: sanitizeText(b.label),
        tone: ['good', 'bad', 'note'].includes(b.tone) ? b.tone : 'note',
        detail: b.detail ? sanitizeText(b.detail) : '',
      }))
      .filter(b => b.label),
    radarSvg: typeof sec.radarSvg === 'string' ? sanitizeSvg(sec.radarSvg) : null,
    quote: sec.quote ? sanitizeText(sec.quote) || null : null,
    quoteLabel: sec.quoteLabel ? sanitizeText(sec.quoteLabel) : '',
    callout: isPlainObj(sec.callout)
      ? {
          title: sanitizeText(safeString(sec.callout.title)),
          text: sanitizeText(safeString(sec.callout.text)),
          tone: ['good', 'bad', 'note'].includes(sec.callout.tone) ? sec.callout.tone : 'note',
        }
      : null,
    tables: secTables,
    table: secTables[0] || null,
  }
}

export function normalizeExportDocument(input = {}) {
  const doc = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const isPlainObj = v => Boolean(v && typeof v === 'object' && !Array.isArray(v))
  const usedSheetNames = new Set()
  const normalizedTables = new WeakMap()
  const title = sanitizeTitleText(safeString(doc.title)) || '北极星 Polaris 导出报告'
  const generatedAt = sanitizeText(safeString(doc.generatedAt)) || todayShanghai()
  const subtitle = sanitizeTitleText(safeString(doc.subtitle)) || `${generatedAt} · 北极星 Polaris`
  const kind = ['mentors', 'comparison', 'dossier', 'table', 'chat', 'document'].includes(doc.kind)
    ? doc.kind
    : 'document'

  const summaryCards = (Array.isArray(doc.summaryCards) ? doc.summaryCards : [])
    .filter(c => isPlainObj(c) && c.label != null)
    .map(c => ({
      label: sanitizeText(c.label),
      value: c.value == null ? '—' : (sanitizeText(c.value) || '—'),
    }))
    .filter(c => c.label)

  const filtersApplied = (Array.isArray(doc.filtersApplied) ? doc.filtersApplied : [])
    .map(f => sanitizeText(f))
    .filter(Boolean)
  const tables = (Array.isArray(doc.tables) ? doc.tables : [])
    .filter(t => isPlainObj(t) && Array.isArray(t.columns) && t.columns.length > 0)
    .map(t => {
      if (normalizedTables.has(t)) return normalizedTables.get(t)
      const norm = normalizeTable(t, { usedSheetNames })
      normalizedTables.set(t, norm)
      return norm
    })
    .filter(t => t.columns.length > 0)

  const inlineSheetNames = new Set(usedSheetNames)
  const sections = (Array.isArray(doc.sections) ? doc.sections : [])
    .filter(isPlainObj)
    .map(sec => normalizeSection(sec, inlineSheetNames, normalizedTables))

  const charts = (Array.isArray(doc.charts) ? doc.charts : [])
    .map(c => {
      if (!isPlainObj(c)) return null
      const svg = sanitizeSvg(c.svg)
      return svg ? { title: sanitizeTitleText(safeString(c.title) || '统计图表'), svg } : null
    })
    .filter(Boolean)

  const sources = dedupeSources(doc.sources).map(s => ({
    ...s,
    number: sourceNumber(safeString(s.id)),
    safeUrl: typeof s.url === 'string' ? safePublicWebUrl(s.url) : null,
  }))

  return {
    title,
    subtitle,
    kind,
    generatedAt,
    summaryCards,
    filtersApplied,
    sections,
    tables,
    charts,
    sources,
  }
}

export const createExportDocument = normalizeExportDocument

export function parseInlineMarkdown(text = "") {
  return parseInlineMarkdownRaw(safeString(text), safePublicWebUrl)
}

export function stripInlineMarkdown(text = "") {
  return stripInlineMarkdownRaw(safeString(text), safePublicWebUrl)
}

export { RADAR_COLORS, sanitizeSvg, parseMarkdownBlocks }
