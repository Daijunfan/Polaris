import { cleanDefensiveText } from "../answer-policy.js"
import { fieldLabels } from "../fields.js"
import {
  exportText,
  internalColumn,
  publicWebUrl,
} from "../presentation.js"
import { sanitizeFilename } from "../formatting.js"
import { safeNumber, safeString } from "./shared.js"

export { sanitizeFilename, safeNumber, safeString }

const EXPLICIT_INTERNAL_KEYS = new Set([
  'key',
  'mentor_id',
  'review_id',
  'student_id',
  'exam_id',
  'profile_id',
  'candidate_id',
  'source_locator',
  'source_location',
  'source_ids',
  'sha256',
  'original_sha256',
  'checksum',
  'hash',
  'file_path',
  'tool_name',
])

const INTERNAL_TOKEN_ID_RE = /(?<![a-z0-9])(?:profile|mentor|student|exam|review|candidate)-[a-f0-9]{12}(?![a-f0-9])/gi
const INTERNAL_FIELD_TOKEN_RE = /(?<![a-z0-9])(?:profile_id|candidate_id|mentor_id|review_id|student_id|exam_id|source_locator|source_location|source_ids|original_sha256|sha256)(?![a-z0-9])/gi
const EXPLICIT_INTERNAL_LABEL_RE = /^(?:profile_id|candidate_id|mentor_id|review_id|student_id|exam_id|source_locator|source_location|source_ids|sha256|original_sha256)$/i

export function isInternalField(column) {
  if (!column || (typeof column !== 'string' && typeof column !== 'object')) return false
  const key = typeof column === 'string' ? column : safeString(column.key)
  const label = typeof column === 'string' ? '' : safeString(column.label).trim()
  if (key && EXPLICIT_INTERNAL_KEYS.has(key)) return true
  if (label && EXPLICIT_INTERNAL_LABEL_RE.test(label)) return true
  return internalColumn(typeof column === 'string' ? column : { key, label })
}

function stripLoneSurrogates(str) {
  return safeString(str).replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
}

function sliceSafeCodeUnits(str, maxUnits) {
  const s = safeString(str)
  const limit = Math.max(0, maxUnits)
  if (s.length <= limit) return s
  let end = limit
  if (end > 0) {
    const code = s.charCodeAt(end - 1)
    if (code >= 0xd800 && code <= 0xdbff) {
      end -= 1
    }
  }
  return s.slice(0, end)
}

function stripOuterQuotesAndSpaces(str) {
  let cur = safeString(str)
  let prev = ''
  while (cur !== prev) {
    prev = cur
    cur = cur.replace(/^['\s]+|['\s]+$/g, '')
  }
  return cur
}

function hasSheetNameCaseInsensitive(usedNames, candidate) {
  const lower = candidate.toLowerCase()
  for (const name of usedNames) {
    if (safeString(name).toLowerCase() === lower) return true
  }
  return false
}

function cleanExcelSheetBase(raw) {
  let cleaned = stripLoneSurrogates(safeString(raw))
    .replace(/[\\/*?:[\]\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
  cleaned = stripOuterQuotesAndSpaces(cleaned)
  cleaned = sliceSafeCodeUnits(cleaned, 31)
  cleaned = stripOuterQuotesAndSpaces(cleaned)
  if (!cleaned) cleaned = '数据表'
  if (/^history$/i.test(cleaned)) cleaned = 'History_'
  return cleaned
}

export function sanitizeSheetName(name, usedNames = new Set()) {
  const baseRaw = cleanExcelSheetBase(name)
  let candidate = baseRaw
  if (!hasSheetNameCaseInsensitive(usedNames, candidate)) {
    usedNames.add(candidate)
    return candidate
  }
  let index = 2
  while (index < 1000) {
    const suffix = `_${index}`
    const prefix = stripOuterQuotesAndSpaces(sliceSafeCodeUnits(baseRaw, Math.max(1, 31 - suffix.length))) || '表'
    candidate = `${prefix}${suffix}`
    if (!hasSheetNameCaseInsensitive(usedNames, candidate)) {
      usedNames.add(candidate)
      return candidate
    }
    index += 1
  }
  let n = usedNames.size + 1
  let fallback = sliceSafeCodeUnits(`表_${n}`, 31)
  while (hasSheetNameCaseInsensitive(usedNames, fallback)) {
    n += 1
    fallback = sliceSafeCodeUnits(`表_${n}`, 31)
  }
  usedNames.add(fallback)
  return fallback
}

export function todayShanghai() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
}

export function stripInternalTokens(text) {
  return safeString(text)
    .replace(INTERNAL_TOKEN_ID_RE, '相关记录')
    .replace(INTERNAL_FIELD_TOKEN_RE, '资料信息')
}

const SOURCE_FILE_LABELS = {
  导师评价: '导师评价',
  初试结果: '初试成绩资料',
  复试结果: '复试结果资料',
}

function sourceFileLabel(name) {
  return typeof name === 'string' && Object.hasOwn(SOURCE_FILE_LABELS, name)
    ? SOURCE_FILE_LABELS[name]
    : '资料来源'
}

const INTERNAL_FENCED_BLOCK_RE = /(?:source_locator|source_location|source_ids|mentor_id|student_id|exam_id|review_id|profile_id|candidate_id|tool_calls|"(?:from|select|filters|parameters|arguments)"\s*:)|(?<![a-z0-9])(?:profile|mentor|student|exam|review|candidate)-[a-f0-9]{12}(?![a-f0-9])/i

function stripInternalFencedBlocks(value) {
  const src = safeString(value)
  if (!src || !src.includes('```')) return src

  const lines = []
  let start = 0
  const len = src.length
  while (start <= len) {
    const nl = src.indexOf('\n', start)
    if (nl < 0) {
      const raw = src.slice(start)
      const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw
      lines.push({ start, end: len, text })
      break
    }
    const raw = src.slice(start, nl)
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    lines.push({ start, end: nl + 1, text })
    start = nl + 1
    if (start === len) break
  }

  let out = ''
  let changed = false
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const stdMatch = line.text.match(/^([ \t]*)(`{3,})([^\n]*)$/)
    if (stdMatch && !stdMatch[3].includes('`'.repeat(stdMatch[2].length)) && i + 1 < lines.length) {
      const fenceLen = stdMatch[2].length
      const closeRe = new RegExp(`^[ \\t]*\`{${fenceLen},}[ \\t]*$`)
      let closeIdx = -1
      for (let j = i + 1; j < lines.length; j += 1) {
        if (closeRe.test(lines[j].text)) {
          closeIdx = j
          break
        }
      }
      const endLine = closeIdx >= 0 ? closeIdx : lines.length - 1
      const block = src.slice(line.start, lines[endLine].end)
      if (INTERNAL_FENCED_BLOCK_RE.test(block)) {
        if (closeIdx >= 0) {
          out += src.slice(lines[endLine].start + lines[endLine].text.length, lines[endLine].end)
        }
        changed = true
      } else {
        out += block
      }
      i = endLine + 1
      continue
    }

    const inlineMatch = line.text.match(/^([^\n]*?)(`{3,})([^\n]*)$/)
    if (inlineMatch && inlineMatch[1] && !inlineMatch[3].includes('`'.repeat(inlineMatch[2].length)) && i + 1 < lines.length) {
      const prefix = inlineMatch[1]
      const fenceLen = inlineMatch[2].length
      const closeLineRe = new RegExp(`^[ \\t]*\`{${fenceLen},}(.*)$`)
      let closeIdx = -1
      let suffix = ''
      for (let j = i + 1; j < lines.length; j += 1) {
        const cm = lines[j].text.match(closeLineRe)
        if (cm) {
          closeIdx = j
          suffix = cm[1] || ''
          break
        }
      }
      const endLine = closeIdx >= 0 ? closeIdx : lines.length - 1
      const block = src.slice(line.start + prefix.length, lines[endLine].end)
      if (INTERNAL_FENCED_BLOCK_RE.test(block)) {
        const trailingNl = closeIdx >= 0
          ? src.slice(lines[endLine].start + lines[endLine].text.length, lines[endLine].end)
          : ''
        out += prefix + suffix + trailingNl
        changed = true
      } else {
        out += src.slice(line.start, lines[endLine].end)
      }
      i = endLine + 1
      continue
    }

    out += src.slice(line.start, line.end)
    i += 1
  }

  return changed ? out : src
}

function convergeInternalMarkers(value) {
  let text = value
  while (true) {
    const next = stripInternalFencedBlocks(
      cleanDefensiveText(text)
        .replace(/<[｜|]{1,2}DSML[｜|]{1,2}[\s\S]*$/gi, '')
        .replace(/\{\{\s*chart\s*\}\}/g, ''),
    )
    if (next === text) break
    text = next
  }
  return text
}

function isBlockedLocalHostname(hostname) {
  const host = safeString(hostname)
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
  if (!host) return true
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    /^127\./.test(host) ||
    /^0+\.0+\.0+\.0+$/.test(host)
  ) {
    return true
  }
  if (
    /^::ffff:(?:7f[0-9a-f]{2}|0+):[0-9a-f]{1,4}$/.test(host) ||
    /^::ffff:(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0+\.0+\.0+\.0+)$/.test(host)
  ) {
    return true
  }
  return false
}

const LOCALHOST_HOST_PATTERN = '(?:(?:[a-z0-9-]+\\.)*localhost\\.?|127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|0\\.0\\.0\\.0|\\[::1\\]|\\[::\\]|\\[::ffff:(?:7f[0-9a-f]{2}:[0-9a-f]{1,4}|127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|0+:0+|0\\.0\\.0\\.0)\\])'
const LOCALHOST_API_RE = new RegExp(`https?:\\/\\/${LOCALHOST_HOST_PATTERN}(?::\\d+)?\\/api\\/[^\\s\`<>|\\[\\]{}，。；）)]*`, 'gi')
const LOCAL_PATH_RE = /(?<![\w:/])(?:file:\/\/)?(?:[A-Za-z]:[\\/]|\/(?:Users|home|tmp|var|private|workspace|api)\/)[^\s`<>|\[\]{}，。；）)]*/gi

export function safePublicWebUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const href = publicWebUrl(value)
  if (!href) return null
  try {
    const host = new URL(href).hostname
    if (isBlockedLocalHostname(host)) return null
    return href
  } catch {
    return null
  }
}

function isBlockedMarkdownLinkTarget(src, contentStart, contentEnd, nextNonWs, nextWs) {
  const start = nextNonWs[contentStart]
  if (start >= contentEnd) return false

  const probe = src.slice(start, Math.min(contentEnd, start + 64))
  const collapsedProbe = probe.replace(/[\u0000-\u0020]+/g, '').toLowerCase()
  const unwrappedProbe = collapsedProbe.startsWith('<') ? collapsedProbe.slice(1) : collapsedProbe
  if (/^(?:javascript|vbscript|data):/i.test(unwrappedProbe)) {
    return true
  }

  let dest = ''
  if (src[start] === '<') {
    const gt = src.indexOf('>', start + 1)
    if (gt > start && gt < contentEnd) {
      dest = src.slice(start + 1, gt).trim()
    } else {
      dest = src.slice(start + 1, contentEnd).trim()
    }
  } else {
    const ws = Math.min(contentEnd, nextWs[start])
    const len = ws - start
    if (len > 512) {
      const schemeMatch = src.slice(start, start + 8).match(/^https?:\/\//i)
      if (schemeMatch) {
        const authStart = start + schemeMatch[0].length
        const authScanEnd = Math.min(ws, authStart + 512)
        let sep = -1
        for (let k = authStart; k < authScanEnd; k += 1) {
          const c = src[k]
          if (c === '/' || c === '?' || c === '#' || c === '\\') {
            sep = k
            break
          }
        }
        if (sep < 0) return true
        dest = src.slice(start, sep)
      } else {
        dest = src.slice(start, Math.min(ws, start + 512))
      }
    } else {
      dest = src.slice(start, ws)
    }
  }

  const unescaped = dest.replace(/\\([\\()])/g, '$1')
  const collapsedDest = unescaped.replace(/[\u0000-\u0020]+/g, '').toLowerCase()
  if (/^(?:javascript|vbscript|data):/i.test(collapsedDest)) {
    return true
  }
  if (/^https?:\/\//i.test(unescaped)) {
    return !safePublicWebUrl(unescaped)
  }
  return false
}

function stripBlockedMarkdownLinks(value) {
  const src = safeString(value)
  if (!src || !src.includes('](')) return src

  const len = src.length
  const closeBracketOf = new Map()
  const bracketStack = []
  const closeParenOf = new Map()
  const parenStack = []

  for (let p = 0; p < len; p += 1) {
    const ch = src[p]
    if (ch === '\\' && p + 1 < len) {
      p += 1
      continue
    }
    if (ch === '[') {
      bracketStack.push(p)
    } else if (ch === ']' && bracketStack.length > 0) {
      closeBracketOf.set(bracketStack.pop(), p)
    } else if (ch === '(') {
      parenStack.push(p)
    } else if (ch === ')' && parenStack.length > 0) {
      closeParenOf.set(parenStack.pop(), p)
    }
  }

  if (closeBracketOf.size === 0 || closeParenOf.size === 0) return src

  const nextNonWs = new Int32Array(len + 1)
  const nextWs = new Int32Array(len + 1)
  let nonWs = len
  let wsPos = len
  nextNonWs[len] = len
  nextWs[len] = len
  for (let p = len - 1; p >= 0; p -= 1) {
    if (/\s/.test(src[p])) wsPos = p
    else nonWs = p
    nextNonWs[p] = nonWs
    nextWs[p] = wsPos
  }

  const keep = new Uint8Array(len)
  keep.fill(1)
  let changed = false

  for (let i = 0; i < len; ) {
    if (!keep[i]) {
      i += 1
      continue
    }
    const ch = src[i]
    if (ch === '\\' && i + 1 < len) {
      i += 2
      continue
    }
    if (ch === '[') {
      const closeBracket = closeBracketOf.get(i)
      if (closeBracket !== undefined && src[closeBracket + 1] === '(') {
        const closeParen = closeParenOf.get(closeBracket + 1)
        if (closeParen !== undefined && nextNonWs[closeBracket + 2] < closeParen) {
          if (isBlockedMarkdownLinkTarget(src, closeBracket + 2, closeParen, nextNonWs, nextWs)) {
            keep[i] = 0
            keep.fill(0, closeBracket, closeParen + 1)
            changed = true
          }
        }
      }
    }
    i += 1
  }

  if (!changed) return src

  let out = ''
  let chunkStart = -1
  for (let i = 0; i < len; i += 1) {
    if (keep[i]) {
      if (chunkStart < 0) chunkStart = i
    } else if (chunkStart >= 0) {
      out += src.slice(chunkStart, i)
      chunkStart = -1
    }
  }
  if (chunkStart >= 0) out += src.slice(chunkStart)
  return out
}

export function preGuardPublicText(value) {
  if (typeof value !== 'string') return value
  const text = stripBlockedMarkdownLinks(convergeInternalMarkers(value))
    .replace(LOCALHOST_API_RE, '内部查询')
    .replace(LOCAL_PATH_RE, '内部资料')
  return text
    .replace(
      /(?:[\w.-]+[/\\])*([^\s`<>|/\\\[\]{}（）()，。；：:"']+)\.(?:md|markdown|pdf|xlsx?|csv|jsonl?|tsx?|jsx?)(?:[:#](?:(?:L|P|page=)?\d*)?(?:-(?:L|P)?\d*)?)?/gi,
      (match, name, offset, input) => {
        if (/https?:\/\/\S*$/.test(input.slice(0, offset))) return match
        if (!(name in SOURCE_FILE_LABELS) || Object.hasOwn(SOURCE_FILE_LABELS, name)) return match
        return '资料来源'
      },
    )
    .replace(/\bcolor_by\s*[:=]\s*["']?([a-z_]+)["']?/g, (match, field) => (
      field in fieldLabels && !Object.hasOwn(fieldLabels, field)
        ? '按业务分类分色'
        : match
    ))
}

export function sanitizeExportFilename(name, fallback = '北极星导出') {
  let text = convergeInternalMarkers(safeString(name))
    .replace(LOCALHOST_API_RE, '内部查询')
  const trimmed = text.trim()
  const standaloneBasename = trimmed.match(
    /^(?:file:\/\/)?(?:[A-Za-z]:[\\/]|\/(?:Users|home|tmp|var|private|workspace|api)\/)[^\n]*[\\/]([^\\/\s`<>|\[\]{}，。；）)]+\.(?:xlsx?|pdf|docx|md|markdown|csv))$/i,
  )
  if (standaloneBasename) {
    text = standaloneBasename[1]
  }
  const stripped = stripInternalTokens(preGuardPublicText(text))
    .replace(/(?:[\w.-]+[/\\])*([^\s`<>|/\\\[\]{}（）()，。；：:"']+)\.(?:jsonl?|tsx?|jsx?)(?:[:#](?:(?:L|P|page=)?\d*)?(?:-(?:L|P)?\d*)?)?/gi, '资料来源')
    .replace(/(?:[\w.-]+[/\\])*([^\s`<>|/\\\[\]{}（）()，。；：:"']+)\.(?:md|markdown|pdf|xlsx?|csv)[:#](?:(?:L|P|page=)?\d+)(?:-(?:L|P)?\d*)?/gi, (_, n) => sourceFileLabel(n))
    .replace(/(?:[\w.-]+[/\\])*(导师评价|初试结果|复试结果)(?:\.(?:md|markdown|pdf|xlsx?|csv))?(?![^\s`<>|/\\\[\]{}（）()，。；：:"'])/gi, (_, n) => sourceFileLabel(n))
    .replace(/原文位置|原文定位|文件路径/g, '资料来源')
  return sanitizeFilename(stripInternalTokens(stripped), fallback)
}

export function sanitizeTitleText(value) {
  if (value == null) return ''
  let text = stripInternalTokens(preGuardPublicText(safeString(value)))
  text = text
    .replace(/(?:[\w.-]+[/\\])*([^\s`<>|/\\\[\]{}（）()，。；：:"']+)\.(?:jsonl?|tsx?|jsx?)(?:[:#](?:(?:L|P|page=)?\d*)?(?:-(?:L|P)?\d*)?)?/gi, (match, _name, offset, input) => (
      /https?:\/\/\S*$/.test(input.slice(0, offset)) ? match : '资料来源'
    ))
    .replace(/(?:[\w.-]+[/\\])*([^\s`<>|/\\\[\]{}（）()，。；：:"']+)\.(?:md|markdown|pdf|xlsx?|csv)[:#](?:(?:L|P|page=)?\d+)(?:-(?:L|P)?\d*)?/gi, (match, name, offset, input) => (
      /https?:\/\/\S*$/.test(input.slice(0, offset))
        ? match
        : sourceFileLabel(name)
    ))
    .replace(/(?:[\w.-]+[/\\])*(导师评价|初试结果|复试结果)(?:\.(?:md|markdown|pdf|xlsx?|csv))?(?![^\s`<>|/\\\[\]{}（）()，。；：:"'])/gi, (match, name, offset, input) => (
      /https?:\/\/\S*$/.test(input.slice(0, offset))
        ? match
        : sourceFileLabel(name)
    ))
    .replace(/原文位置|原文定位|文件路径/g, '资料来源')
    .replace(/\[S(\d+)\]/g, '[$1]')
  return stripInternalTokens(text)
}

export function sanitizeText(value, options) {
  if (value == null) return ''
  const preCleaned = stripInternalTokens(preGuardPublicText(safeString(value)))
  const exported = exportText(preCleaned, options)
  if (exported == null || exported === '') return ''
  return stripInternalTokens(exported)
}

export const cleanText = sanitizeText

