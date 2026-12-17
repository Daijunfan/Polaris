import { parseConservativeNumber } from '../../lib/formatting.js'
import { splitGfmCells, isGfmTableStart, isGfmTableRow } from '../../lib/gfm-table.js'
import { publicText } from '../../lib/presentation.js'
import { isMissing } from '../presentation.js'

export { splitGfmCells, isGfmTableStart, isGfmTableRow }
export const HAS_INLINE_MD_RE = /[*_`[\]~\\]/

export function tokenizeInlineCell(text, depth = 0) {
  if (!text || depth > 3 || !HAS_INLINE_MD_RE.test(text)) return [text]
  const out = []
  let buf = ''
  let i = 0
  const flush = () => {
    if (buf) {
      out.push(buf)
      buf = ''
    }
  }
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!~|]/.test(text[i + 1])) {
      buf += text[i + 1]
      i += 2
      continue
    }
    if (ch === '`') {
      const close = text.indexOf('`', i + 1)
      if (close > i + 1) {
        flush()
        out.push({ type: 'code', text: text.slice(i + 1, close) })
        i = close + 1
        continue
      }
    }
    if (ch === '[') {
      const closeBracket = text.indexOf(']', i + 1)
      if (closeBracket > i + 1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2)
        if (closeParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket)
          const href = text.slice(closeBracket + 2, closeParen).trim()
          flush()
          out.push({ type: 'link', href, children: tokenizeInlineCell(label, depth + 1) })
          i = closeParen + 1
          continue
        }
      }
    }
    if (ch === '*' && text[i + 1] === '*') {
      const close = text.indexOf('**', i + 2)
      if (close > i + 2) {
        flush()
        out.push({ type: 'strong', children: tokenizeInlineCell(text.slice(i + 2, close), depth + 1) })
        i = close + 2
        continue
      }
    }
    if (ch === '~' && text[i + 1] === '~') {
      const close = text.indexOf('~~', i + 2)
      if (close > i + 2) {
        flush()
        out.push({ type: 'del', children: tokenizeInlineCell(text.slice(i + 2, close), depth + 1) })
        i = close + 2
        continue
      }
    }
    if (ch === '*' && text[i + 1] !== '*' && text[i + 1] !== ' ') {
      const close = text.indexOf('*', i + 1)
      if (close > i + 1 && text[close - 1] !== ' ') {
        flush()
        out.push({ type: 'em', children: tokenizeInlineCell(text.slice(i + 1, close), depth + 1) })
        i = close + 1
        continue
      }
    }
    buf += ch
    i += 1
  }
  flush()
  return out
}

function tokensToPlain(tokens) {
  let out = ''
  for (const tok of tokens) {
    if (typeof tok === 'string') out += tok
    else if (tok.type === 'code') out += tok.text
    else if (tok.children) out += tokensToPlain(tok.children)
  }
  return out
}

export function stripInlineCell(raw) {
  if (!raw || !HAS_INLINE_MD_RE.test(raw)) return raw || ''
  return tokensToPlain(tokenizeInlineCell(raw))
}

// Split top-level Markdown blocks outside fenced code blocks, isolating standalone GFM tables
// so completed blocks stay memoized and streaming tables parse incrementally in O(1) per row.
export function splitMarkdownBlocks(source) {
  if (!source) return []
  const lines = source.split('\n')
  const blocks = []
  let current = []
  let inFence = false
  const flushCurrent = () => {
    if (current.length) {
      blocks.push({ type: 'md', text: current.join('\n') })
      current = []
    }
  }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence
      current.push(line)
      continue
    }
    if (!inFence && i + 1 < lines.length && isGfmTableStart(line, lines[i + 1])) {
      flushCurrent()
      const expectedCols = splitGfmCells(line).length
      const tableLines = [line, lines[i + 1]]
      let j = i + 2
      while (j < lines.length && isGfmTableRow(lines[j], expectedCols)) {
        tableLines.push(lines[j])
        j += 1
      }
      blocks.push({ type: 'table', text: tableLines.join('\n') })
      i = j - 1
      continue
    }
    if (!inFence && line.trim() === '' && current.length > 0) {
      const next = lines[i + 1]
      const prevIsList = /^\s*(?:[-*+]|\d+[.)])\s+/.test(current[0])
      const nextIsList = typeof next === 'string' && /^\s*(?:[-*+]|\d+[.)])\s+/.test(next)
      const nextIsIndented = typeof next === 'string' && /^(?: {2,}|\t)\S/.test(next)
      if ((prevIsList && nextIsList) || nextIsIndented) {
        current.push(line)
        continue
      }
      flushCurrent()
      continue
    }
    current.push(line)
  }
  flushCurrent()
  return blocks
}

export function updateIncrementalGfmTable(prev, source) {
  const src = String(source || '')
  if (prev && prev.source === src) return prev

  // O(1) pure-append streaming fast path: avoid splitting all prior rows or cloning matrices.
  if (
    prev &&
    prev._canAppend &&
    prev.source &&
    src.length > prev.source.length &&
    src[prev.source.length] === '\n' &&
    src.startsWith(prev.source)
  ) {
    const appendedLines = src.slice(prev.source.length + 1).split('\n')
    const baseCols = prev.baseCols
    const colCount = baseCols.length
    const parsedLines = prev.parsedLines
    const rawMatrix = prev.rawMatrix
    const plainMatrix = prev.plainMatrix
    const numMatrix = prev.numMatrix
    const colNonMissing = prev.colNonMissing
    const colNumeric = prev.colNumeric
    const startIdx = parsedLines.length
    prev._canAppend = false

    for (let i = 0; i < appendedLines.length; i += 1) {
      const line = appendedLines[i]
      const rawCells = splitGfmCells(line)
      const plainCells = new Array(colCount)
      const numCells = new Array(colCount)
      for (let c = 0; c < colCount; c += 1) {
        const raw = rawCells[c] ?? ''
        const plain = stripInlineCell(raw)
        plainCells[c] = plain
        if (!isMissing(plain)) {
          colNonMissing[c] += 1
          const num = parseConservativeNumber(plain, baseCols[c])
          numCells[c] = num
          if (num !== null) colNumeric[c] += 1
        } else {
          numCells[c] = null
        }
      }
      parsedLines.push(line)
      rawMatrix.push(rawCells)
      plainMatrix.push(plainCells)
      numMatrix.push(numCells)
    }

    const totalRows = parsedLines.length
    const colIsNumeric = baseCols.map((_, c) => colNonMissing[c] > 0 && colNumeric[c] === colNonMissing[c])
    const sameColTypes =
      prev.colIsNumeric.length === colIsNumeric.length &&
      prev.colIsNumeric.every((v, idx) => v === colIsNumeric[idx])
    const columns = sameColTypes
      ? prev.columns
      : baseCols.map((col, c) => ({ ...col, type: colIsNumeric[c] ? 'number' : 'string' }))

    const rows = sameColTypes ? prev.rows.slice() : new Array(totalRows)
    const rowStart = sameColTypes ? startIdx : 0
    for (let r = rowStart; r < totalRows; r += 1) {
      const rowObj = { __index: r }
      const plainCells = plainMatrix[r]
      const numCells = numMatrix[r]
      for (let c = 0; c < colCount; c += 1) {
        const plain = plainCells[c]
        if (isMissing(plain)) rowObj[baseCols[c].key] = null
        else if (colIsNumeric[c] && numCells[c] !== null) rowObj[baseCols[c].key] = numCells[c]
        else rowObj[baseCols[c].key] = plain
      }
      if (sameColTypes) rows.push(rowObj)
      else rows[r] = rowObj
    }

    return {
      source: src,
      _canAppend: true,
      headerLine: prev.headerLine,
      dividerLine: prev.dividerLine,
      headerLabels: prev.headerLabels,
      baseCols,
      parsedLines,
      rawMatrix,
      plainMatrix,
      numMatrix,
      colNonMissing,
      colNumeric,
      colIsNumeric,
      columns,
      rows,
    }
  }

  const lines = src ? src.split('\n') : []
  const headerLine = lines[0] || ''
  const dividerLine = lines[1] || ''
  const bodyLines = lines.slice(2)
  const sameHeader = Boolean(prev && prev.headerLine === headerLine && prev.dividerLine === dividerLine)

  let headerLabels
  let baseCols
  let parsedLines
  let rawMatrix
  let plainMatrix
  let numMatrix
  let colNonMissing
  let colNumeric
  let startIdx = 0

  if (sameHeader) {
    headerLabels = prev.headerLabels
    baseCols = prev.baseCols
    let prefix = 0
    const maxPrefix = Math.min(prev.parsedLines.length, bodyLines.length)
    while (prefix < maxPrefix && prev.parsedLines[prefix] === bodyLines[prefix]) {
      prefix += 1
    }
    if (prefix === prev.parsedLines.length) {
      parsedLines = prev.parsedLines.slice()
      rawMatrix = prev.rawMatrix.slice()
      plainMatrix = prev.plainMatrix.slice()
      numMatrix = prev.numMatrix.slice()
      colNonMissing = prev.colNonMissing.slice()
      colNumeric = prev.colNumeric.slice()
    } else {
      parsedLines = prev.parsedLines.slice(0, prefix)
      rawMatrix = prev.rawMatrix.slice(0, prefix)
      plainMatrix = prev.plainMatrix.slice(0, prefix)
      numMatrix = prev.numMatrix.slice(0, prefix)
      colNonMissing = new Array(baseCols.length).fill(0)
      colNumeric = new Array(baseCols.length).fill(0)
      for (let r = 0; r < prefix; r += 1) {
        for (let c = 0; c < baseCols.length; c += 1) {
          if (!isMissing(plainMatrix[r][c])) {
            colNonMissing[c] += 1
            if (numMatrix[r][c] !== null) colNumeric[c] += 1
          }
        }
      }
    }
    startIdx = prefix
  } else {
    headerLabels = splitGfmCells(headerLine).map(stripInlineCell)
    baseCols = headerLabels.map((label, i) => ({
      key: /关联状态|匹配状态|成绩归属/.test(label) ? 'match_status' : `col${i}`,
      label,
      index: i,
    }))
    parsedLines = []
    rawMatrix = []
    plainMatrix = []
    numMatrix = []
    colNonMissing = new Array(baseCols.length).fill(0)
    colNumeric = new Array(baseCols.length).fill(0)
    startIdx = 0
  }

  const colCount = baseCols.length
  for (let r = startIdx; r < bodyLines.length; r += 1) {
    const line = bodyLines[r]
    const rawCells = splitGfmCells(line)
    const plainCells = new Array(colCount)
    const numCells = new Array(colCount)
    for (let c = 0; c < colCount; c += 1) {
      const raw = rawCells[c] ?? ''
      const plain = stripInlineCell(raw)
      plainCells[c] = plain
      if (!isMissing(plain)) {
        colNonMissing[c] += 1
        const num = parseConservativeNumber(plain, baseCols[c])
        numCells[c] = num
        if (num !== null) colNumeric[c] += 1
      } else {
        numCells[c] = null
      }
    }
    parsedLines.push(line)
    rawMatrix.push(rawCells)
    plainMatrix.push(plainCells)
    numMatrix.push(numCells)
  }

  const colIsNumeric = baseCols.map((_, c) => colNonMissing[c] > 0 && colNumeric[c] === colNonMissing[c])
  const sameColTypes = Boolean(
    sameHeader &&
    prev.colIsNumeric &&
    prev.colIsNumeric.length === colIsNumeric.length &&
    prev.colIsNumeric.every((v, idx) => v === colIsNumeric[idx]),
  )
  const columns = sameColTypes
    ? prev.columns
    : baseCols.map((col, c) => ({ ...col, type: colIsNumeric[c] ? 'number' : 'string' }))

  const rows = sameColTypes ? prev.rows.slice(0, startIdx) : []
  const rowStart = sameColTypes ? startIdx : 0
  for (let r = rowStart; r < bodyLines.length; r += 1) {
    const rowObj = { __index: r }
    const plainCells = plainMatrix[r]
    const numCells = numMatrix[r]
    for (let c = 0; c < colCount; c += 1) {
      const plain = plainCells[c]
      if (isMissing(plain)) rowObj[baseCols[c].key] = null
      else if (colIsNumeric[c] && numCells[c] !== null) rowObj[baseCols[c].key] = numCells[c]
      else rowObj[baseCols[c].key] = plain
    }
    rows.push(rowObj)
  }

  return {
    source: src,
    _canAppend: true,
    headerLine,
    dividerLine,
    headerLabels,
    baseCols,
    parsedLines,
    rawMatrix,
    plainMatrix,
    numMatrix,
    colNonMissing,
    colNumeric,
    colIsNumeric,
    columns,
    rows,
  }
}

function stripStrayDetailsHtml(text) {
  if (!text || !/<\/?(?:details|summary)\b/i.test(text)) return text || ''
  const parts = String(text).split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g)
  return parts
    .map((part, idx) =>
      idx % 2 === 1
        ? part
        : part
            .replace(/<details\b[^>]*>\s*<summary\b[^>]*>[\s\S]*?<\/summary>\s*<\/details>/gi, '')
            .replace(/<\/?(?:details|summary)\b[^>]*>/gi, '')
            .replace(/\n{3,}/g, '\n\n'),
    )
    .join('')
}

function linkifyCitations(text) {
  const cleaned = stripStrayDetailsHtml(text)
  if (!cleaned) return ''
  const parts = cleaned.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g)
  return parts.map((part, idx) => {
    if (idx % 2 === 1) return part
    return part
      .replace(/\[S(\d+)\](?!\()/g, '[S$1](#source-S$1)')
      .replace(/(?<![!\]\w])\[(\d{1,4})\](?![(\[:\w])/g, (m, num) => {
        const n = Number(num)
        return n >= 1 && n <= 2000 ? `[S${num}](#source-S${num})` : m
      })
  }).join('')
}

function finalizeStreamingCache(raw, blocks, existingFrozen, existingTailStart, preserveFilenames, preserveKey) {
  let frozenBlocks = existingFrozen
  let tailRawStart = existingTailStart
  const tailSlice = raw.slice(tailRawStart)
  const breakIdx = tailSlice.lastIndexOf('\n\n')
  if (breakIdx >= 0) {
    const candidateRaw = raw.slice(0, tailRawStart + breakIdx + 2)
    const fenceCount = (candidateRaw.match(/^[ \t]*(?:```|~~~)/gm) || []).length
    if (fenceCount % 2 === 0) {
      const committedMd = linkifyCitations(publicText(candidateRaw, { preserveFilenames }))
      const committedBlocks = splitMarkdownBlocks(committedMd)
      const tailOnly = raw.slice(tailRawStart + breakIdx + 2)
      const tailBlocks = tailOnly ? splitMarkdownBlocks(linkifyCitations(publicText(tailOnly, { preserveFilenames }))) : []
      if (committedBlocks.length + tailBlocks.length === blocks.length) {
        frozenBlocks = committedBlocks
        tailRawStart = tailRawStart + breakIdx + 2
        blocks = tailBlocks.length ? [...frozenBlocks, ...tailBlocks] : frozenBlocks
      }
    }
  }

  let tableMeta = null
  const lastBlock = blocks.at(-1)
  if (lastBlock?.type === 'table') {
    const activeRaw = raw.slice(tailRawStart).trimEnd()
    const fenceCount = (raw.slice(0, tailRawStart).match(/^[ \t]*(?:```|~~~)/gm) || []).length
    if (fenceCount % 2 === 0 && !activeRaw.includes('```') && !activeRaw.includes('~~~')) {
      const rawLines = activeRaw.split('\n')
      for (let i = rawLines.length - 2; i >= 0; i -= 1) {
        if (isGfmTableStart(rawLines[i], rawLines[i + 1])) {
          const h = splitGfmCells(rawLines[i])
          const bodyOk = rawLines.length > i + 2 && rawLines.slice(i + 2).every(l => isGfmTableRow(l, h.length))
          if (bodyOk) {
            tableMeta = {
              rawHeader: `${rawLines[i]}\n${rawLines[i + 1]}`,
              cols: h.length,
              cleanText: lastBlock.text,
            }
          }
          break
        }
      }
    }
  }
  return { raw, streaming: true, preserveKey, blocks, frozenBlocks, tailRawStart, tableMeta }
}

// Incremental O(1)-per-row preprocessing cache for streaming Markdown responses.
// Keeps completed leading blocks frozen and projects only newly appended table rows/tail chunks.
export function updateStreamingMarkdownBlocks(prev, content, streaming, options = {}) {
  const preserveFilenames = options?.preserveFilenames
  const preserveKey = Array.isArray(preserveFilenames) && preserveFilenames.length ? preserveFilenames.join('\0') : ''
  const raw = content == null ? '' : String(content)
  if (!raw) return { raw: '', streaming, preserveKey, blocks: [], tableMeta: null, frozenBlocks: [], tailRawStart: 0 }
  if (prev && prev.raw === raw && prev.streaming === streaming && (prev.preserveKey || '') === preserveKey) return prev

  if (streaming && prev && prev.streaming && (prev.preserveKey || '') === preserveKey && raw.length > prev.raw.length && raw.startsWith(prev.raw)) {
    const delta = raw.slice(prev.raw.length)
    if (
      prev.tableMeta &&
      delta.startsWith('\n') &&
      !delta.includes('\n\n') &&
      !delta.includes('```') &&
      !delta.includes('~~~')
    ) {
      const newLines = delta.slice(1).split('\n')
      if (newLines.length > 0 && newLines.every(l => isGfmTableRow(l, prev.tableMeta.cols))) {
        const cleanDeltaRows = newLines
          .map(line => {
            const projected = publicText(`${prev.tableMeta.rawHeader}\n${line}`, { preserveFilenames }).trim()
            const pLines = projected.split('\n')
            const rowLine = pLines.length >= 3 ? pLines.slice(2).join('\n').trim() : ''
            return linkifyCitations(rowLine)
          })
          .filter(Boolean)
        if (cleanDeltaRows.length === newLines.length) {
          const nextTableText = `${prev.tableMeta.cleanText}\n${cleanDeltaRows.join('\n')}`
          const nextBlocks = [...prev.blocks.slice(0, -1), { type: 'table', text: nextTableText }]
          return {
            raw,
            streaming: true,
            preserveKey,
            blocks: nextBlocks,
            frozenBlocks: prev.frozenBlocks,
            tailRawStart: prev.tailRawStart,
            tableMeta: { ...prev.tableMeta, cleanText: nextTableText },
          }
        }
      }
    }

    const tailSlice = raw.slice(prev.tailRawStart)
    const tailMarkdown = linkifyCitations(publicText(tailSlice, { preserveFilenames }))
    const tailBlocks = splitMarkdownBlocks(tailMarkdown)
    const blocks = prev.frozenBlocks.length ? [...prev.frozenBlocks, ...tailBlocks] : tailBlocks
    return finalizeStreamingCache(raw, blocks, prev.frozenBlocks, prev.tailRawStart, preserveFilenames, preserveKey)
  }

  const markdown = linkifyCitations(publicText(raw, { preserveFilenames }))
  const blocks = splitMarkdownBlocks(markdown)
  if (!streaming) {
    return { raw, streaming: false, preserveKey, blocks, frozenBlocks: [], tailRawStart: 0, tableMeta: null }
  }
  return finalizeStreamingCache(raw, blocks, [], 0, preserveFilenames, preserveKey)
}
