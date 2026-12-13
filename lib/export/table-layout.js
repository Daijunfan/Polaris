import { displayWidth } from '../formatting.js'

/**
 * Shared table layout algorithms for paged/document exports (PDF, HTML print, DOCX).
 * Prevents narrow single-character CJK columns and negative/overflowing width calculations.
 */

export function computeTableColumnWeights(columns, rows, formatCellFn, stripFn, { sampleSize = 20, maxWeight = 28 } = {}) {
  const safeRows = Array.isArray(rows) ? rows.slice(0, sampleSize) : []
  return (columns || []).map(col => {
    const hdr = stripFn(String(col.label || col.key || ''))
    const hdrW = displayWidth(hdr) * 0.72
    let totalW = 0
    for (const r of safeRows) {
      const raw = r && Object.hasOwn(r, col.key) ? r[col.key] : null
      const cellStr = stripFn(String(formatCellFn(raw, col) ?? ''))
      totalW += displayWidth(cellStr) * 0.55
    }
    const avgW = safeRows.length ? totalW / safeRows.length : 4
    return Math.min(maxWeight, Math.max(4, Math.max(hdrW, avgW)))
  })
}

const IDENTITY_NAME_LABEL_RE = /^(?:导师(?:姓名)?|老师(?:姓名)?|教师(?:姓名)?|学生(?:姓名)?|姓名|名称)$/
const IDENTITY_COLLEGE_LABEL_RE = /^(?:学院|所属学院|院系)$/

function normalizedColLabel(col) {
  return String(col?.label || '').replace(/[\s*_`]/g, '')
}

export function pickIdentityColumns(cols, maxIdCols = 2) {
  const preferred = []
  const byKey = key => cols.find(c => c.key === key)
  const nameCol = byKey('name') || byKey('mentor_name') || byKey('student_name') || cols.find(c => IDENTITY_NAME_LABEL_RE.test(normalizedColLabel(c)))
  const collegeCol = byKey('college') || cols.find(c => c !== nameCol && IDENTITY_COLLEGE_LABEL_RE.test(normalizedColLabel(c)))
  if (nameCol) preferred.push(nameCol)
  if (collegeCol && preferred.length < maxIdCols) preferred.push(collegeCol)
  if (preferred.length) return preferred
  return cols.slice(0, Math.min(maxIdCols, cols.length))
}

export function splitWideTable(table, { maxCols = 7, maxIdCols = 2 } = {}) {
  const cols = table?.columns || []
  if (cols.length <= maxCols) return [table]

  const idCols = pickIdentityColumns(cols, maxIdCols)
  const idKeys = new Set(idCols.map(c => c.key))
  const rest = cols.filter(c => !idKeys.has(c.key))
  const chunkSize = Math.max(1, maxCols - idCols.length)
  const chunks = []
  const baseTitle = table.title || '数据表'
  const totalParts = Math.ceil(rest.length / chunkSize)

  for (let i = 0; i < rest.length; i += chunkSize) {
    const partIndex = chunks.length + 1
    const groupCols = [...idCols, ...rest.slice(i, i + chunkSize)]
    chunks.push({
      ...table,
      title: partIndex === 1 ? table.title : `${baseTitle}（续表 ${partIndex}/${totalParts}）`,
      description: partIndex === 1 ? table.description : '',
      columns: groupCols,
    })
  }
  return chunks
}

/**
 * Water-filling proportional column width allocator.
 * Guarantees:
 * - every column width >= min(minWidth, floor(targetWidth / n)) > 0
 * - sum(widths) === targetWidth (exact integer/float balance)
 * Never dumps accumulated deficit onto the final column.
 */
export function distributeColumnWidths(weights, targetWidth, minWidth, { integer = false } = {}) {
  const n = weights.length
  if (!n) return []
  const safeTarget = Math.max(n, Number(targetWidth) || 0)
  const effectiveMin = Math.max(1, Math.min(minWidth, Math.floor(safeTarget / n)))
  const safeWeights = weights.map(w => (Number.isFinite(w) && w > 0 ? w : 1))

  const pinned = new Array(n).fill(false)
  const widths = new Array(n).fill(0)

  let remainingWidth = safeTarget
  let remainingWeight = safeWeights.reduce((a, b) => a + b, 0)

  while (true) {
    let newlyPinned = false
    for (let i = 0; i < n; i += 1) {
      if (pinned[i]) continue
      const share = remainingWeight > 0 ? (safeWeights[i] / remainingWeight) * remainingWidth : remainingWidth
      if (share < effectiveMin) {
        pinned[i] = true
        widths[i] = effectiveMin
        remainingWidth -= effectiveMin
        remainingWeight -= safeWeights[i]
        newlyPinned = true
      }
    }
    if (!newlyPinned) break
  }

  for (let i = 0; i < n; i += 1) {
    if (pinned[i]) continue
    const share = remainingWeight > 0 ? (safeWeights[i] / remainingWeight) * remainingWidth : effectiveMin
    widths[i] = integer ? Math.max(effectiveMin, Math.floor(share)) : Math.max(effectiveMin, share)
  }

  // Distribute rounding remainder across unpinned (widest) columns so sum === safeTarget strictly.
  let diff = safeTarget - widths.reduce((a, b) => a + b, 0)
  if (integer) {
    diff = Math.round(diff)
    const order = [...Array(n).keys()].sort((a, b) => widths[b] - widths[a])
    let cursor = 0
    while (diff !== 0 && cursor < order.length * 4) {
      const idx = order[cursor % order.length]
      if (diff > 0) {
        widths[idx] += 1
        diff -= 1
      } else if (widths[idx] > effectiveMin) {
        widths[idx] -= 1
        diff += 1
      }
      cursor += 1
    }
  } else if (Math.abs(diff) > 1e-6) {
    const widest = widths.reduce((best, val, idx) => (val > widths[best] ? idx : best), 0)
    widths[widest] = Math.max(effectiveMin, widths[widest] + diff)
  }

  return widths
}
