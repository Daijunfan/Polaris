import { publicWebUrl } from '../presentation.js'
import { splitGfmCells, isGfmTableStart, isGfmTableRow } from '../gfm-table.js'
import { safeString as coerceText } from './shared.js'

function plainTextFromTokens(tokens = []) {
  return tokens.map(t => (t.children ? plainTextFromTokens(t.children) : (t.text || ''))).join('')
}

function lowerBound(arr, target) {
  let lo = 0
  let hi = arr.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (arr[mid] < target) lo = mid + 1
    else hi = mid
  }
  return lo
}

function createLineInlineIndex(src, lineStart, limit, inLink) {
  const tickEnd = new Map()
  const runsByLen = new Map()
  for (let p = lineStart; p < limit; ) {
    if (src[p] === '`') {
      let end = p
      while (end < limit && src[end] === '`') end += 1
      const len = end - p
      let list = runsByLen.get(len)
      if (!list) {
        list = []
        runsByLen.set(len, list)
      }
      list.push({ start: p, end })
      for (let q = p; q < end; q += 1) tickEnd.set(q, end)
      p = end
    } else {
      p += 1
    }
  }

  const findBacktickSpan = start => {
    const runEnd = tickEnd.get(start)
    if (runEnd === undefined) return null
    const tickLen = runEnd - start
    const list = runsByLen.get(tickLen)
    if (!list || list.length === 0) return null
    let lo = 0
    let hi = list.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (list[mid].start < runEnd) lo = mid + 1
      else hi = mid
    }
    if (lo >= list.length) return null
    const closeRun = list[lo]
    let code = src.slice(runEnd, closeRun.start)
    if (tickLen > 1 && code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim().length > 0) {
      code = code.slice(1, -1)
    }
    return { code, end: closeRun.end }
  }

  const closeParenOf = new Map()
  const parenStack = []
  const closeBracketOf = new Map()
  const bracketStack = []
  for (let p = lineStart; p < limit; p += 1) {
    const ch = src[p]
    if (/\s/.test(ch)) {
      parenStack.length = 0
    } else if (ch === '(') {
      parenStack.push(p)
    } else if (ch === ')' && parenStack.length > 0) {
      closeParenOf.set(parenStack.pop(), p)
    }
  }

  if (!inLink) {
    for (let p = lineStart; p < limit; ) {
      const ch = src[p]
      if (ch === '\\' && p + 1 < limit) {
        p += 2
        continue
      }
      if (ch === '`') {
        const span = findBacktickSpan(p)
        if (span) {
          p = span.end
          continue
        }
        p += 1
        continue
      }
      if (ch === '[') {
        bracketStack.push(p)
      } else if (ch === ']' && bracketStack.length > 0) {
        closeBracketOf.set(bracketStack.pop(), p)
      }
      p += 1
    }
  }

  const linkCache = new Map()
  const parseMarkdownLinkAt = start => {
    if (inLink || src[start] !== '[') return null
    if (linkCache.has(start)) return linkCache.get(start)
    const closeBracket = closeBracketOf.get(start)
    if (closeBracket === undefined || closeBracket <= start + 1 || src[closeBracket + 1] !== '(') {
      linkCache.set(start, null)
      return null
    }
    const closeParen = closeParenOf.get(closeBracket + 1)
    if (closeParen === undefined || closeParen <= closeBracket + 2) {
      linkCache.set(start, null)
      return null
    }
    const res = {
      label: src.slice(start + 1, closeBracket),
      url: src.slice(closeBracket + 2, closeParen),
      end: closeParen + 1,
    }
    linkCache.set(start, res)
    return res
  }

  const starRuns = []
  const doubleUnderPositions = []
  let lastLen2OrMorePos = -1
  let lastClosing1Or3Pos = -1

  for (let p = lineStart; p < limit; ) {
    const ch = src[p]
    if (ch === '\\' && p + 1 < limit) {
      p += 2
      continue
    }
    if (ch === '`') {
      const span = findBacktickSpan(p)
      if (span) {
        p = span.end
        continue
      }
      p += 1
      continue
    }
    if (ch === '[' && !inLink) {
      const link = parseMarkdownLinkAt(p)
      if (link) {
        p = link.end
        continue
      }
      p += 1
      continue
    }
    if (ch === '*') {
      let k = p
      while (k < limit && src[k] === '*') k += 1
      const len = k - p
      const prevWs = /\s/.test(src[p - 1] || '')
      const nextWs = /\s/.test(src[p + 1] || '')
      if (len >= 2) lastLen2OrMorePos = p
      if ((len === 1 || len >= 3) && !prevWs) lastClosing1Or3Pos = p
      starRuns.push({ pos: p, len, prevWs, nextWs })
      p = k
      continue
    }
    if (ch === '_' && src.startsWith('__', p)) {
      let k = p
      while (k < limit && src[k] === '_') k += 1
      doubleUnderPositions.push(k - 2)
      p = k
      continue
    }
    p += 1
  }

  const findClosingStarRun = (from, targetLen) => {
    if (targetLen === 2 && from > lastLen2OrMorePos) return null
    if (targetLen === 1 && from > lastClosing1Or3Pos) return null

    let lo = 0
    let hi = starRuns.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (starRuns[mid].pos + starRuns[mid].len <= from) lo = mid + 1
      else hi = mid
    }

    let innerSingle = false
    let innerDouble = false
    let firstSingleFallback = null

    for (let idx = lo; idx < starRuns.length; idx += 1) {
      const r = starRuns[idx]
      const partial = r.pos < from
      const j = partial ? from : r.pos
      const runLen = partial ? r.pos + r.len - from : r.len
      const prevWs = partial ? /\s/.test(src[j - 1] || '') : r.prevWs
      const nextWs = partial ? /\s/.test(src[j + 1] || '') : r.nextWs

      if (targetLen === 2) {
        if (runLen === 2) {
          return {
            pos: j,
            end: j + 2,
            exact: !innerSingle,
            unclosedSingle: innerSingle,
            consumedThirdStar: false,
          }
        }
        if (runLen >= 3) {
          if (innerSingle) {
            return {
              pos: j + runLen - 2,
              end: j + runLen,
              exact: true,
              unclosedSingle: false,
              consumedThirdStar: true,
            }
          }
          return {
            pos: j,
            end: j + 2,
            exact: false,
            unclosedSingle: false,
            consumedThirdStar: false,
          }
        }
        if (runLen === 1) {
          if (!innerSingle && !nextWs) {
            innerSingle = true
          } else if (innerSingle && !prevWs) {
            innerSingle = false
          }
        }
      } else {
        if (runLen === 1 && !prevWs) {
          if (!innerDouble) {
            return { pos: j, end: j + 1, exact: true }
          }
          if (!firstSingleFallback) {
            firstSingleFallback = { pos: j, end: j + 1, exact: false }
          }
        } else if (runLen === 2) {
          innerDouble = !innerDouble
        } else if (runLen >= 3 && !prevWs) {
          if (innerDouble) {
            return { pos: j + runLen - 1, end: j + runLen, exact: true }
          }
          return { pos: j, end: j + 1, exact: false }
        }
      }
    }

    return firstSingleFallback
  }

  const findClosingDoubleUnder = from => {
    if (!doubleUnderPositions.length) return -1
    const idx = lowerBound(doubleUnderPositions, from)
    return idx < doubleUnderPositions.length ? doubleUnderPositions[idx] : -1
  }

  return {
    findBacktickSpan,
    parseMarkdownLinkAt,
    findClosingStarRun,
    findClosingDoubleUnder,
  }
}

function pushTextToken(tokens, text) {
  if (!text) return
  const prev = tokens[tokens.length - 1]
  if (prev && prev.type === 'text' && !prev.children) {
    prev.text += text
    return
  }
  tokens.push({ type: 'text', text })
}

function parseInlineNodes(src, { inLink = false, depth = 0, resolveUrl = publicWebUrl } = {}) {
  if (!src) return []
  if (depth >= 8) return [{ type: 'text', text: src }]

  const tokens = []
  let i = 0
  let textStart = 0

  const flushText = end => {
    if (end > textStart) {
      pushTextToken(tokens, src.slice(textStart, end))
    }
  }

  let lineStart = 0
  let limit = src.indexOf('\n')
  if (limit < 0) limit = src.length
  let lineIndex = null
  const ensureLineIndex = () => lineIndex || (lineIndex = createLineInlineIndex(src, lineStart, limit, inLink))

  while (i < src.length) {
    if (i >= limit) {
      i += 1
      lineStart = i
      const nl = src.indexOf('\n', lineStart)
      limit = nl >= 0 ? nl : src.length
      lineIndex = null
      continue
    }

    const ch = src[i]

    if (ch === '\\' && i + 1 < limit && /[\\`*_{}[\]()#+\-.!]/.test(src[i + 1])) {
      flushText(i)
      pushTextToken(tokens, src[i + 1])
      i += 2
      textStart = i
      continue
    }

    if (ch === '`') {
      const span = ensureLineIndex().findBacktickSpan(i)
      if (span) {
        flushText(i)
        tokens.push({ type: 'code', text: span.code, code: true })
        i = span.end
        textStart = i
        continue
      }
      while (i < limit && src[i] === '`') i += 1
      continue
    }

    if (ch === '[' && !inLink) {
      const link = ensureLineIndex().parseMarkdownLinkAt(i)
      if (link) {
        flushText(i)
        const children = parseInlineNodes(link.label, { inLink: true, depth: depth + 1, resolveUrl })
        const safe = resolveUrl(link.url)
        if (safe) {
          tokens.push({
            type: 'link',
            text: plainTextFromTokens(children),
            url: safe,
            children,
          })
        } else {
          for (const child of children) {
            if (child.type === 'text' && !child.children) pushTextToken(tokens, child.text)
            else tokens.push(child)
          }
        }
        i = link.end
        textStart = i
        continue
      }
    }

    if (ch === '*') {
      let starLen = 0
      while (i + starLen < limit && src[i + starLen] === '*') starLen += 1
      if (starLen === 3) {
        const idx = ensureLineIndex()
        const close2 = idx.findClosingStarRun(i + 2, 2)
        if (close2 && (!close2.unclosedSingle || close2.consumedThirdStar)) {
          const inner = src.slice(i + 2, close2.pos)
          if (inner) {
            flushText(i)
            const children = parseInlineNodes(inner, { inLink, depth: depth + 1, resolveUrl })
            tokens.push({
              type: 'bold',
              text: plainTextFromTokens(children),
              bold: true,
              children,
            })
            i = close2.end
            textStart = i
            continue
          }
        }
        const close1 = idx.findClosingStarRun(i + 1, 1)
        if (close1) {
          const inner = src.slice(i + 1, close1.pos)
          if (inner) {
            flushText(i)
            const children = parseInlineNodes(inner, { inLink, depth: depth + 1, resolveUrl })
            tokens.push({
              type: 'italic',
              text: plainTextFromTokens(children),
              italic: true,
              children,
            })
            i = close1.end
            textStart = i
            continue
          }
        }
        if (close2) {
          const inner = src.slice(i + 2, close2.pos)
          if (inner) {
            flushText(i)
            const children = parseInlineNodes(inner, { inLink, depth: depth + 1, resolveUrl })
            tokens.push({
              type: 'bold',
              text: plainTextFromTokens(children),
              bold: true,
              children,
            })
            i = close2.end
            textStart = i
            continue
          }
        }
      } else if (starLen === 2) {
        const close2 = ensureLineIndex().findClosingStarRun(i + 2, 2)
        if (close2 && close2.pos > i + 2) {
          flushText(i)
          const children = parseInlineNodes(src.slice(i + 2, close2.pos), { inLink, depth: depth + 1, resolveUrl })
          tokens.push({
            type: 'bold',
            text: plainTextFromTokens(children),
            bold: true,
            children,
          })
          i = close2.end
          textStart = i
          continue
        }
      } else if (starLen === 1 && !/\s/.test(src[i + 1] || '')) {
        const close1 = ensureLineIndex().findClosingStarRun(i + 1, 1)
        if (close1 && close1.pos > i + 1) {
          flushText(i)
          const children = parseInlineNodes(src.slice(i + 1, close1.pos), { inLink, depth: depth + 1, resolveUrl })
          tokens.push({
            type: 'italic',
            text: plainTextFromTokens(children),
            italic: true,
            children,
          })
          i = close1.end
          textStart = i
          continue
        }
      }
      i += starLen
      continue
    }

    if (src.startsWith('__', i) && src[i + 2] !== '_') {
      const close = ensureLineIndex().findClosingDoubleUnder(i + 2)
      if (close > i + 2) {
        flushText(i)
        const children = parseInlineNodes(src.slice(i + 2, close), { inLink, depth: depth + 1, resolveUrl })
        tokens.push({
          type: 'bold',
          text: plainTextFromTokens(children),
          bold: true,
          children,
        })
        i = close + 2
        textStart = i
        continue
      }
    }

    i += 1
  }

  flushText(src.length)
  return tokens
}

export function parseInlineMarkdown(text = '', resolveUrl = publicWebUrl) {
  const src = coerceText(text)
  const tokens = parseInlineNodes(src, { inLink: false, depth: 0, resolveUrl })
  return tokens.length ? tokens : [{ type: 'text', text: '' }]
}

export function stripInlineMarkdown(text = '', resolveUrl = publicWebUrl) {
  return plainTextFromTokens(parseInlineMarkdown(text, resolveUrl))
}

export function parseMarkdownBlocks(markdown = '') {
  const lines = coerceText(markdown).replace(/\r\n?/g, '\n').split('\n')
  const blocks = []

  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) {
      i += 1
      continue
    }
    if (/^```/.test(trimmed)) {
      const codeLines = []
      i += 1
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1
      if (codeLines.length) blocks.push({ type: 'code', text: codeLines.join('\n') })
      continue
    }
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (headingMatch) {
      blocks.push({ type: 'heading', level: headingMatch[1].length, text: headingMatch[2].trim() })
      i += 1
      continue
    }
    if (/^[-*_]{3,}$/.test(trimmed)) {
      i += 1
      continue
    }
    if (i + 1 < lines.length && isGfmTableStart(line, lines[i + 1])) {
      const headers = splitGfmCells(line)
      const rows = []
      let end = i + 2
      while (end < lines.length && isGfmTableRow(lines[end], headers.length)) {
        rows.push(splitGfmCells(lines[end]))
        end += 1
      }
      blocks.push({ type: 'table', headers, rows })
      i = end
      continue
    }
    if (/^>\s?/.test(trimmed)) {
      const quoteLines = []
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i += 1
      }
      blocks.push({ type: 'quote', text: quoteLines.join('\n') })
      continue
    }
    if (/^(?:[-*+]|\d+[.)])\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^(?:[-*+]|\d+[.)])\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^(?:[-*+]|\d+[.)])\s+/, ''))
        i += 1
      }
      blocks.push({ type: 'list', items })
      continue
    }
    const paraLines = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(?:#{1,4}\s+|```|>\s?|(?:[-*+]|\d+[.)])\s+|[-*_]{3,}$)/.test(lines[i].trim())
    ) {
      if (i + 1 < lines.length && isGfmTableStart(lines[i], lines[i + 1])) break
      paraLines.push(lines[i].trim())
      i += 1
    }
    if (paraLines.length) {
      blocks.push({ type: 'paragraph', text: paraLines.join('\n') })
    }
  }
  return blocks
}
