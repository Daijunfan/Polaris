import { isGfmDividerLine, isGfmTableRow, isGfmTableStart } from '../../lib/gfm-table.js'

function maskUnorderedStarBullet(line) {
  return line.replace(/^([ \t]*)\*([ \t]+)/, '$1 $2')
}

export function nextStreamPrefix(target, currentLen, options = {}) {
  if (!target || currentLen >= target.length) return target
  if (typeof document !== 'undefined' && document.hidden) return target
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return target
  const backlog = target.length - currentLen
  const step = Number.isInteger(options?.maxStep) && options.maxStep > 0
    ? Math.min(options.maxStep, backlog)
    : Math.max(3, Math.ceil(backlog / 5))
  let end = Math.min(target.length, currentLen + step)
  // Avoid splitting a UTF-16 surrogate pair or a multi-character Markdown emphasis delimiter (**).
  if (end < target.length) {
    const code = target.charCodeAt(end - 1)
    if (code >= 0xd800 && code <= 0xdbff) end += 1
    if (end < target.length && target[end - 1] === '*' && target[end] === '*') end += 1
  }
  // Never leave unclosed inline Markdown tokens or citation tags visible mid-frame.
  const lineStart = target.lastIndexOf('\n', end - 1) + 1
  const lineSlice = target.slice(lineStart, end)
  const nlIndex = target.indexOf('\n', end)
  const lineEnd = nlIndex < 0 ? target.length : nlIndex
  const restOfLine = target.slice(end, lineEnd)
  const prevLineEnd = lineStart > 0 ? lineStart - 1 : -1
  const prevLineStart = prevLineEnd > 0 ? target.lastIndexOf('\n', prevLineEnd - 1) + 1 : 0
  const prevLine = prevLineEnd >= 0 ? target.slice(prevLineStart, prevLineEnd) : ''
  const fullLine = target.slice(lineStart, lineEnd)
  const nextLineStart = nlIndex >= 0 ? nlIndex + 1 : -1
  const nextLineNl = nextLineStart >= 0 ? target.indexOf('\n', nextLineStart) : -1
  const nextLine = nextLineStart >= 0 ? target.slice(nextLineStart, nextLineNl < 0 ? target.length : nextLineNl) : ''
  const isTableRow =
    isGfmTableStart(fullLine, nextLine) ||
    isGfmDividerLine(fullLine) ||
    (isGfmTableRow(fullLine) && (isGfmDividerLine(prevLine) || isGfmTableRow(prevLine)))
  if (isTableRow) {
    // Commit complete table rows atomically regardless of row character length.
    if (restOfLine.length > 0) {
      end = lineEnd
    }
    // If landing on the opening header of a Markdown table and the divider + first data row
    // are already buffered, reveal header + divider + first data row atomically so raw pipe text never flashes.
    const prevWasTable = isGfmDividerLine(prevLine) || isGfmTableRow(prevLine)
    if (!prevWasTable && end < target.length && target[end] === '\n') {
      const divStart = end + 1
      const divNl = target.indexOf('\n', divStart)
      const divEnd = divNl < 0 ? target.length : divNl
      const divLine = target.slice(divStart, divEnd)
      if (isGfmTableStart(fullLine, divLine)) {
        if (divEnd < target.length && target[divEnd] === '\n') {
          const firstRowStart = divEnd + 1
          const firstRowNl = target.indexOf('\n', firstRowStart)
          const firstRowEnd = firstRowNl < 0 ? target.length : firstRowNl
          const firstRow = target.slice(firstRowStart, firstRowEnd)
          if (isGfmTableRow(firstRow)) {
            end = firstRowEnd
          } else {
            end = divEnd
          }
        } else {
          end = divEnd
        }
      }
    }
  } else if (/^\s*```/.test(lineSlice) && restOfLine.length > 0 && restOfLine.length <= 200) {
    end += restOfLine.length
  } else {
    const snapOrRetreat = (absOpen, closeEnd) => {
      if (absOpen > currentLen) {
        // Backtrack cleanly before opening token unless closing is short and immediately nearby.
        if (closeEnd != null && closeEnd - end <= 48) end = closeEnd
        else end = absOpen
      } else if (closeEnd != null) {
        // Frame started at/inside the opening token — reveal the complete span atomically (no length cap).
        end = closeEnd
      }
    }

    const checkDelim = (openRe, closeStr, transformSlice = s => s) => {
      const slice = transformSlice(target.slice(lineStart, end))
      const matches = [...slice.matchAll(openRe)]
      if (matches.length % 2 === 1) {
        const absOpen = lineStart + matches.at(-1).index
        let closeAt = -1
        if (closeStr === '*') {
          // Find closing single '*' on same line, skipping '**' pairs.
          const tail = target.slice(end, lineEnd).replace(/\*\*/g, '  ')
          const m = tail.match(/\*/)
          if (m) closeAt = end + m.index
        } else {
          const idx = target.indexOf(closeStr, end)
          if (idx >= 0 && idx < lineEnd) closeAt = idx
        }
        snapOrRetreat(absOpen, closeAt >= 0 ? closeAt + closeStr.length : null)
      }
    }

    checkDelim(/\*\*/g, '**')
    checkDelim(/`/g, '`')
    checkDelim(/\*/g, '*', s => maskUnorderedStarBullet(s).replace(/\*\*/g, '  '))

    const openBracket = target.slice(lineStart, end).lastIndexOf('[')
    if (openBracket >= 0) {
      const absOpen = lineStart + openBracket
      const tail = target.slice(absOpen, lineEnd)
      const citeMatch = tail.match(/^\[S\d+\]/)
      const linkMatch = tail.match(/^\[[^\]]+\]\([^)]+\)/)
      if (citeMatch && absOpen + citeMatch[0].length > end) {
        end = absOpen + citeMatch[0].length
      } else if (linkMatch && absOpen + linkMatch[0].length > end) {
        snapOrRetreat(absOpen, absOpen + linkMatch[0].length)
      } else if (!citeMatch && !linkMatch && /^\[[^\]]*(?:\]\([^)]*)?$/.test(target.slice(absOpen, end))) {
        if (absOpen > currentLen) end = absOpen
      }
    }
  }
  return target.slice(0, Math.min(target.length, end))
}
