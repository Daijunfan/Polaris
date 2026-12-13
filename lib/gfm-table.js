// Shared pure GFM table grammar used consistently across streaming delivery,
// client progressive rendering, incremental table parsing, presentation cleanup, and exports.

export const GFM_DIVIDER_LINE_RE = /^\s*\|?\s*:?-{1,}:?(?:\s*\|\s*:?-{1,}:?)*\s*\|?\s*$/
export const POTENTIAL_DIVIDER_PREFIX_RE = /^\s*\|?\s*[:\-|\s]+$/
export const NON_TABLE_PREFIX_RE = /^\s*(?:>|#{1,6}\s|(?:```|~~~)|(?:[-*+]|\d+[.)])\s)/

function countTrailingSlashes(str, endIdx) {
  let n = 0
  for (let i = endIdx; i >= 0 && str[i] === '\\'; i -= 1) n += 1
  return n
}

export function splitGfmCells(line) {
  const s = String(line || '').trim()
  let start = 0
  let end = s.length
  if (s[start] === '|') start += 1
  if (end > start && s[end - 1] === '|' && countTrailingSlashes(s, end - 2) % 2 === 0) {
    end -= 1
  }
  const cells = []
  let buf = ''
  for (let i = start; i < end; i += 1) {
    if (s[i] === '|') {
      if (countTrailingSlashes(s, i - 1) % 2 === 1) {
        buf = buf.slice(0, -1) + '|'
        continue
      }
      cells.push(buf.trim())
      buf = ''
    } else {
      buf += s[i]
    }
  }
  cells.push(buf.trim())
  return cells
}

export function isGfmDividerLine(line) {
  if (!line || !GFM_DIVIDER_LINE_RE.test(line)) return false
  // Require at least one pipe so plain horizontal rules ("---") are never treated as dividers.
  if (!line.includes('|')) return false
  const cells = splitGfmCells(line)
  return cells.length > 0 && cells.every(c => /^:?-{1,}:?$/.test(c))
}

export function isGfmTableStart(headerLine, dividerLine) {
  if (!headerLine || !dividerLine) return false
  if (NON_TABLE_PREFIX_RE.test(headerLine)) return false
  if (!headerLine.includes('|')) return false
  if (!GFM_DIVIDER_LINE_RE.test(dividerLine)) return false
  const trimmedHeader = headerLine.trim()
  // For single-column tables without internal pipes, require outer pipes on header or divider
  // so plain prose + "---" setext headings or horizontal rules never false-trigger.
  if (!dividerLine.includes('|') && !trimmedHeader.startsWith('|') && !trimmedHeader.endsWith('|')) return false
  const hCells = splitGfmCells(headerLine)
  const dCells = splitGfmCells(dividerLine)
  return hCells.length > 0 && hCells.length === dCells.length && dCells.every(c => /^:?-{1,}:?$/.test(c))
}

export function isGfmTableRow(line, expectedCols = null) {
  if (!line || !line.trim()) return false
  if (NON_TABLE_PREFIX_RE.test(line)) return false
  if (!line.includes('|')) return false
  // Allow optional leading/trailing pipes independently on every row (GFM compliant),
  // while requiring exact column count on unpiped rows so prose containing `|` isn't swallowed.
  if (expectedCols != null && expectedCols > 1 && !/^\s*\|/.test(line)) {
    const cells = splitGfmCells(line)
    if (cells.length !== expectedCols) return false
  }
  return true
}
