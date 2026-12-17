import {
  formatDisciplineText as baseFormatDisciplineText,
  formatDirectionLine as baseFormatDirectionLine,
} from '../lib/formatting.js'

export function formatDisciplineText(raw) {
  if (raw == null || raw === '') return ''
  let text = String(baseFormatDisciplineText(raw) ?? raw)
  text = text
    .replace(/((?:博士|硕士)?指导学)[博硕]?科([：:])\s*(?:(?:博士|硕士)?指导学[博硕]?科[：:]\s*)+/gu, '$1科$2')
    .replace(/(\d{4,6})\s*\|\s*([\u4e00-\u9fa5A-Za-z])/gu, '$1 $2')
    .replace(/\s*\|\s*/g, ' / ')
    .replace(/[,，、]+\s*(?=[；;\n]|$)/gu, '')
    .split('\n')
    .map(line => line.replace(/[，,、;；]+\s*$/gu, '').trimEnd())
    .join('\n')
    .trim()
  return text
}

export function formatDirectionLine(raw) {
  if (raw == null || raw === '') return ''
  const base = String(baseFormatDirectionLine(raw) ?? raw)
  return formatDisciplineText(base)
    .replace(/[,，、;；\s]+$/gu, '')
    .replace(/([、,，;；])\s*[,，、;；]+/gu, '$1')
    .trim()
}

export {
  internalColumn,
  isMissing,
  isStatusColumn,
  statusInfo,
  columnLabel,
  escapeHtml,
  sanitizeFilename,
  resultTitle,
  numericColumn,
  display,
  csvText,
  effortLabel,
  compactNumber,
  sourcesMarkdown,
  messageMarkdown,
  formatAcademicSummary,
  formatTableField,
} from '../lib/formatting.js'
