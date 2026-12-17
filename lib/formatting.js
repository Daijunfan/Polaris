import {
  cleanDirectionText,
  exportText,
  formatDisciplineText,
  internalColumn,
  publicArtifact,
  publicMessage,
  publicSource,
  sourceNumber,
} from './presentation.js'

export { cleanDirectionText, formatDisciplineText, internalColumn }

const STATUSES = {
  unique: ['可确认归属', '姓名与专业可唯一对应到这条记录。'],
  ambiguous: ['归属待确认', '有多条可能对应的记录，不能确定导师归属，未用于导师历史分数统计。'],
  unmatched: ['暂无对应资料', '现有名册中未找到可确认的对应记录。'],
  unlinked: ['暂无成绩记录', '未关联到初试成绩；招生类型为保研。'],
  not_admitted: ['未拟录取', '原始复试结果未标记为拟录取，不关联在读名册。'],
}

export const isMissing = value =>
  value == null ||
  value === '' ||
  ['未知', '—', '-', '暂无数据', '暂无资料', '未提供', '未记录', '未记载', 'N/A'].includes(value)

export const isStatusColumn = column =>
  /(?:^|_)match_status$/.test(column.key) || /关联状态|匹配状态|成绩归属说明/.test(column.label || '')

export const statusInfo = value => STATUSES[value] || null

export const columnLabel = column => (isStatusColumn(column) ? '成绩归属说明' : column.label || column.key)

const numberFormatterCache = new Map()
export function getNumberFormatter(fractionDigits = 0) {
  const key = Number.isInteger(fractionDigits) && fractionDigits >= 0 ? fractionDigits : 0
  let fmt = numberFormatterCache.get(key)
  if (!fmt) {
    fmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2, minimumFractionDigits: key })
    numberFormatterCache.set(key, fmt)
  }
  return fmt
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]))
}

export const escapeXml = escapeHtml

export function displayWidth(value) {
  let width = 0
  for (const ch of String(value ?? '')) {
    const code = ch.codePointAt(0) || 0
    width += code > 0x2e80 ? 2 : 1
  }
  return width
}

const IDENTIFIER_COLUMN_RE = /(?:^|_)(?:code|id|no|num|phone|tel|zip|qq|year)$|代码|编号|学号|邮编|电话|年份/i

export function isIdentifierColumn(column) {
  if (!column) return false
  const key = typeof column === 'string' ? column : column.key || ''
  const label = typeof column === 'string' ? column : column.label || ''
  return IDENTIFIER_COLUMN_RE.test(key) || IDENTIFIER_COLUMN_RE.test(label)
}

export function isPreservedCodeString(raw) {
  if (typeof raw !== 'string') return false
  const s = raw.trim()
  // Preserve leading-zero numeric codes (e.g. "083900", "081200") as text.
  return /^0\d+$/.test(s)
}

export function parseConservativeNumber(raw, column = null) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s || isIdentifierColumn(column) || isPreservedCodeString(s)) return null
  if (!/^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(s)) return null
  const num = Number(s.replaceAll(',', ''))
  return Number.isFinite(num) ? num : null
}

export function sanitizeFilename(value, fallback = '北极星导出') {
  let raw = ''
  if (value != null) {
    try { raw = typeof value === 'string' ? value : String(value) } catch { raw = '' }
  }
  const cleaned = raw
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim()
  return cleaned || fallback
}

export function resultTitle(artifact) {
  const match = artifact.title.match(/(?:[（(\s·：:]|^)(?:共|前)?(\d+)\s*[位名](?:导师|老师)?[）)]?\s*$/)
  const total = artifact.expected_rows || artifact.rows.length
  return match && Number(match[1]) === total
    ? artifact.title.slice(0, match.index).trim() || artifact.title
    : artifact.title
}

export function numericColumn(column, rows) {
  if (column.type === 'money') return true
  if (column.type === 'number') return true
  if (column.type && column.type !== 'unknown') return false
  const values = rows.map(row => row[column.key]).filter(v => !isMissing(v))
  return values.length > 0 && values.every(v => typeof v === 'number')
}

export function display(value, column) {
  if (isMissing(value)) return '—'
  if (column?.type === 'money' && typeof value === 'string') {
    const fmt = getNumberFormatter(0)
    return value
      .split('–')
      .map(part => fmt.format(Number(part)))
      .join('–')
  }
  if (/(?:^|_)admission_type$/.test(column?.key || '')) {
    return ({ exam: '考研', recommended: '保研' })[value] || String(value)
  }
  if (column && isStatusColumn(column) && statusInfo(value)) return statusInfo(value)[0]
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'number') {
    if (column?.key === 'year' || isIdentifierColumn(column)) return String(value)
    const fixed = /^(score_reexam|score_total|score_first_mean|score_first_median)$/.test(column?.key || '')
    return getNumberFormatter(column?.fractionDigits ?? (fixed ? 2 : 0)).format(value)
  }
  if (Array.isArray(value)) return value.join('、') || '—'
  return String(value)
}

export function formatCsvField(value) {
  if (value == null) return '""'
  let text = Array.isArray(value) ? value.map(v => (v == null ? '' : String(v))).join('、') : String(value)
  if (typeof value === 'string' && /^(?:[\s\u0000-\u001f]*[=+@-]|[\t\r])/.test(text)) {
    text = `'${text}`
  }
  return `"${text.replaceAll('"', '""')}"`
}

export function csvText({ rows, columns }) {
  const visible = columns.filter(column => !internalColumn(column))
  return (
    '\uFEFF' +
    [
      visible.map(column => formatCsvField(columnLabel(column))).join(','),
      ...rows.map(row =>
        visible
          .map(column =>
            formatCsvField(
              row[column.key] == null
                ? null
                : typeof row[column.key] === 'number'
                  ? row[column.key]
                  : display(row[column.key], column),
            ),
          )
          .join(','),
      ),
    ].join('\r\n')
  )
}

export const effortLabel = value =>
  ({ off: '关闭', none: '关闭', auto: '跟随模型', low: '低', medium: '中', high: '高', max: '最高 · Max' })[value] || value

export function compactNumber(value) {
  if (value >= 1048576) return `${(value / 1048576).toFixed(value % 1048576 ? 1 : 0)}M`
  if (value >= 1024) return `${(value / 1024).toFixed(value >= 102400 ? 0 : 1).replace(/\.0$/, '')}K`
  return String(value || 0)
}

export function sourcesMarkdown(sources) {
  return [...new Map(sources.map(source => [source.id, publicSource(source)])).values()]
    .map(source => {
      const title = source.url ? `[${source.title}](${source.url})` : source.title
      return `- **[${sourceNumber(source.id)}] ${title}**${[
        source.publisher,
        source.published_at || source.year,
        source.fetched_at ? `抓取 ${new Date(source.fetched_at).toLocaleDateString('zh-CN')}` : null,
      ]
        .filter(Boolean)
        .map(value => ` · ${value}`)
        .join('')}`
    })
    .join('\n')
}

export function messageMarkdown(message, { withSources = true } = {}) {
  const safe = publicMessage(message)
  const escape = value => String(value).replaceAll('|', '\\|').replaceAll('\n', ' ')
  const tables = (safe.artifacts || []).map(original => {
    const artifact = publicArtifact({ ...original, type: 'table' })
    const columns = artifact.columns.filter(column => !internalColumn(column))
    return `### ${artifact.title}\n\n${artifact.description}\n\n| ${columns.map(column => escape(columnLabel(column))).join(' | ')} |\n| ${columns.map(() => '---').join(' | ')} |\n${artifact.rows.map(row => '| ' + columns.map(column => escape(display(row[column.key], column))).join(' | ') + ' |').join('\n')}`
  })
  const sources = [...(safe.sources || []), ...(safe.artifacts || []).flatMap(artifact => artifact.sources || [])]
  const preserveFilenames = (safe.files || []).map(file => file?.name).filter(Boolean)
  return [
    exportText(safe.content, { preserveFilenames }),
    ...tables,
    withSources && sources.length ? `### 资料来源\n\n${sourcesMarkdown(sources)}` : null,
  ]
    .filter(Boolean)
    .join('\n\n')
}

export function formatAcademicSummary(value, title = '') {
  if (value == null) return null
  let text = String(value).replace(/\r\n?/g, '\n').trim()
  if (!text) return null
  const cleanTitle = String(title || '').trim()
  text = text.replace(/^(?:职称|职务)[：:]\s*/u, '').trim()
  if (cleanTitle) {
    const escaped = cleanTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    text = text.replace(new RegExp(`^${escaped}(?:[；;：:,，·/]|\\s)+`, 'u'), '').trim()
  }
  text = text
    .replace(/^(?:教授级高级工程师|正高级工程师|高级工程师|特聘研究员|特聘副研究员|副研究员|研究员|副教授|教授|助理教授|讲师)[；;：:,，·/]\s*/u, '')
    .trim()
  if (!text || (cleanTitle && text === cleanTitle)) return null
  return text
}

export function formatDirectionLine(value) {
  const formatted = formatDisciplineText(value)
  if (!formatted) return ''
  return formatted
    .replace(/\r?\n+/g, ' ')
    .replace(/\s*&\s*/g, ' / ')
    .replace(/\s*[,，;；]+\s*/g, '、')
    .replace(/、{2,}/g, '、')
    .replace(/^[、\s]+|[、\s]+$/g, '')
}

export function formatTableField(columnKey, rawText, mentorTitle = '') {
  if (['directions', 'personal_directions', 'research_areas', 'direction_summary'].includes(columnKey)) {
    return cleanDirectionText(rawText) || ''
  }
  if (['doctoral_evidence', 'profile_evidence', 'research_evidence', 'admissions'].includes(columnKey)) {
    return formatDisciplineText(rawText)
  }
  if (columnKey === 'academic_summary') {
    return formatAcademicSummary(rawText, mentorTitle)
  }
  return rawText
}
