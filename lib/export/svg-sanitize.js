import { escapeXml } from '../formatting.js'
import { fingerprintAxes } from '../insights.js'
import { safeString as coerceText } from './shared.js'

export const RADAR_COLORS = ['#1d4b8f', '#d97706', '#0d9488', '#7c3aed']

/**
 * Generates an inline standalone SVG radar chart matching src/components/MentorInsight.jsx geometry.
 */
export function radarSvg(series = [], options = {}) {
  const cleanSeries = Array.isArray(series)
    ? series.filter(item => item && typeof item === 'object' && !Array.isArray(item))
    : []
  if (!cleanSeries.length) return ''
  const safeOpts = options && typeof options === 'object' && !Array.isArray(options) ? options : {}
  const sanitizeLabel = typeof safeOpts.sanitizeText === 'function' ? safeOpts.sanitizeText : coerceText
  const showLabels = safeOpts.showLabels !== undefined ? Boolean(safeOpts.showLabels) : true
  const minSize = showLabels ? 120 : 40
  const size = Number.isFinite(safeOpts.size) && safeOpts.size > 0 ? Math.max(minSize, safeOpts.size) : 240
  const center = size / 2
  const radius = size / 2 - (showLabels ? 46 : 10)
  const count = fingerprintAxes.length
  const point = (index, value) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count
    const d = (radius * value) / 5
    return [Number((center + d * Math.cos(angle)).toFixed(2)), Number((center + d * Math.sin(angle)).toFixed(2))]
  }

  const axisScore = (item, key) => {
    const raw = item.fingerprint?.[key]?.value
    if (typeof raw === 'number') return Number.isFinite(raw) ? Math.max(0, Math.min(5, raw)) : null
    if (typeof raw === 'string') {
      const trimmed = raw.trim()
      if (!trimmed) return null
      const num = Number(trimmed)
      return Number.isFinite(num) ? Math.max(0, Math.min(5, num)) : null
    }
    return null
  }

  const ariaLabel = '培养画像：' + cleanSeries
    .map(item => {
      const itemName = coerceText(item.name)
      return (itemName ? `${sanitizeLabel(itemName)} ` : '') + fingerprintAxes.map(axis => `${coerceText(axis.label)}${axisScore(item, axis.key) ?? '无记录'}`).join('，')
    })
    .join('；')

  const rings = [1, 2, 3, 4, 5].map(level => {
    const pts = fingerprintAxes.map((_, idx) => point(idx, level).join(',')).join(' ')
    const dash = level === 5 ? ' stroke-dasharray="3 3"' : ''
    const stroke = level === 5 ? '#cbd5e1' : '#e2e8f0'
    return `<polygon points="${pts}" fill="none" stroke="${stroke}" stroke-width="1"${dash}/>`
  }).join('')

  const axes = fingerprintAxes.map((axis, idx) => {
    const [x, y] = point(idx, 5)
    const [lx, ly] = point(idx, 6.08)
    const anchor = Math.abs(lx - center) < 4 ? 'middle' : lx > center ? 'start' : 'end'
    const empty = cleanSeries.every(item => axisScore(item, axis.key) == null)
    const labelColor = empty ? '#64748b' : '#334155'
    const labelEl = showLabels
      ? `<text x="${lx}" y="${ly}" text-anchor="${anchor}" dominant-baseline="middle" font-family="PingFang SC, Hiragino Sans GB, Microsoft YaHei, Noto Sans CJK SC, sans-serif" font-size="11.5" font-weight="600" fill="${labelColor}">${escapeXml(coerceText(axis.label))}</text>`
      : ''
    return `<g><line x1="${center}" y1="${center}" x2="${x}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/>${labelEl}</g>`
  }).join('')

  const polygons = cleanSeries.map((item, seriesIndex) => {
    const color = escapeXml(coerceText(item.color) || RADAR_COLORS[seriesIndex % RADAR_COLORS.length])
    const values = fingerprintAxes.map(axis => axisScore(item, axis.key) ?? 0)
    const pts = values.map((v, idx) => point(idx, Math.max(v, 0.15)).join(',')).join(' ')
    const fillOpacity = cleanSeries.length > 1 ? '0.12' : '0.18'
    const dots = values.map((v, idx) => {
      if (!v) return ''
      const [cx, cy] = point(idx, v)
      return `<circle cx="${cx}" cy="${cy}" r="3.2" fill="#ffffff" stroke="${color}" stroke-width="2"/>`
    }).join('')
    return `<g><polygon points="${pts}" fill="${color}" fill-opacity="${fillOpacity}" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>${dots}</g>`
  }).join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${escapeXml(ariaLabel)}">${rings}${axes}${polygons}</svg>`
}

const SVG_ALLOWED_TAGS = new Map([
  ['svg', 'svg'],
  ['g', 'g'],
  ['defs', 'defs'],
  ['title', 'title'],
  ['desc', 'desc'],
  ['path', 'path'],
  ['circle', 'circle'],
  ['ellipse', 'ellipse'],
  ['rect', 'rect'],
  ['polygon', 'polygon'],
  ['polyline', 'polyline'],
  ['line', 'line'],
  ['text', 'text'],
  ['tspan', 'tspan'],
  ['lineargradient', 'linearGradient'],
  ['radialgradient', 'radialGradient'],
  ['stop', 'stop'],
  ['clippath', 'clipPath'],
  ['pattern', 'pattern'],
  ['mask', 'mask'],
])

const SVG_TEXT_TAGS = new Set(['text', 'tspan', 'title', 'desc'])
const SVG_RAW_DROP_TAGS = new Set(['script', 'style', 'textarea'])
const SVG_UNWRAP_TAGS = new Set(['a'])

const SVG_ALLOWED_ATTRS = new Map([
  ['xmlns', 'xmlns'],
  ['id', 'id'],
  ['class', 'class'],
  ['role', 'role'],
  ['aria-label', 'aria-label'],
  ['aria-hidden', 'aria-hidden'],
  ['viewbox', 'viewBox'],
  ['width', 'width'],
  ['height', 'height'],
  ['preserveaspectratio', 'preserveAspectRatio'],
  ['style', 'style'],
  ['opacity', 'opacity'],
  ['transform', 'transform'],
  ['d', 'd'],
  ['x', 'x'],
  ['y', 'y'],
  ['x1', 'x1'],
  ['y1', 'y1'],
  ['x2', 'x2'],
  ['y2', 'y2'],
  ['cx', 'cx'],
  ['cy', 'cy'],
  ['r', 'r'],
  ['rx', 'rx'],
  ['ry', 'ry'],
  ['points', 'points'],
  ['dx', 'dx'],
  ['dy', 'dy'],
  ['rotate', 'rotate'],
  ['textlength', 'textLength'],
  ['fill', 'fill'],
  ['fill-opacity', 'fill-opacity'],
  ['fill-rule', 'fill-rule'],
  ['stroke', 'stroke'],
  ['stroke-width', 'stroke-width'],
  ['stroke-opacity', 'stroke-opacity'],
  ['stroke-dasharray', 'stroke-dasharray'],
  ['stroke-dashoffset', 'stroke-dashoffset'],
  ['stroke-linecap', 'stroke-linecap'],
  ['stroke-linejoin', 'stroke-linejoin'],
  ['stroke-miterlimit', 'stroke-miterlimit'],
  ['clip-path', 'clip-path'],
  ['clip-rule', 'clip-rule'],
  ['mask', 'mask'],
  ['text-anchor', 'text-anchor'],
  ['dominant-baseline', 'dominant-baseline'],
  ['alignment-baseline', 'alignment-baseline'],
  ['font-family', 'font-family'],
  ['font-size', 'font-size'],
  ['font-weight', 'font-weight'],
  ['font-style', 'font-style'],
  ['letter-spacing', 'letter-spacing'],
  ['word-spacing', 'word-spacing'],
  ['offset', 'offset'],
  ['stop-color', 'stop-color'],
  ['stop-opacity', 'stop-opacity'],
  ['gradientunits', 'gradientUnits'],
  ['gradienttransform', 'gradientTransform'],
  ['spreadmethod', 'spreadMethod'],
  ['fx', 'fx'],
  ['fy', 'fy'],
  ['patternunits', 'patternUnits'],
  ['patterncontentunits', 'patternContentUnits'],
  ['patterntransform', 'patternTransform'],
  ['clippathunits', 'clipPathUnits'],
  ['maskunits', 'maskUnits'],
  ['maskcontentunits', 'maskContentUnits'],
])

const SAFE_CSS_PROPS = new Set([
  'width',
  'max-width',
  'min-width',
  'height',
  'max-height',
  'min-height',
  'display',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'opacity',
  'fill',
  'stroke',
  'stroke-width',
  'font-family',
  'font-size',
  'font-weight',
  'color',
  'background',
  'background-color',
])

const SVG_NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  colon: ':',
  tab: '\t',
  newline: '\n',
  nbsp: ' ',
  sol: '/',
  lpar: '(',
  rpar: ')',
  semi: ';',
  equals: '=',
}

function decodeHtmlEntities(str) {
  let out = coerceText(str)
  for (let pass = 0; pass < 3; pass += 1) {
    const next = out
      .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
        const code = Number.parseInt(hex, 16)
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
      })
      .replace(/&#(\d+);?/g, (_, dec) => {
        const code = Number.parseInt(dec, 10)
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
      })
      .replace(/&([a-z]+);/gi, (m, name) => {
        const lower = name.toLowerCase()
        return Object.hasOwn(SVG_NAMED_ENTITIES, lower) ? SVG_NAMED_ENTITIES[lower] : m
      })
    if (next === out) break
    out = next
  }
  return out
}

function sanitizeSvgStyle(decoded) {
  if (/[\u0000-\u001f\u007f\\]|\/\*|\*\/|@|url\s*\(|expression\s*\(|var\s*\(|(?:javascript|vbscript|data)\s*:/i.test(decoded)) {
    return null
  }
  const safeDecls = []
  for (const decl of decoded.split(';')) {
    const trimmed = decl.trim()
    if (!trimmed) continue
    const colon = trimmed.indexOf(':')
    if (colon <= 0) return null
    const prop = trimmed.slice(0, colon).trim().toLowerCase()
    const val = trimmed.slice(colon + 1).trim()
    if (!SAFE_CSS_PROPS.has(prop) || !val) continue
    if (!/^[a-zA-Z0-9#%.,()_\s-]+$/.test(val)) continue
    if (/(?:url|expression|var)\s*\(/i.test(val) || /(?:javascript|vbscript|data)\s*:/i.test(val)) continue
    safeDecls.push(`${prop}:${val}`)
  }
  return safeDecls.length ? safeDecls.join(';') : null
}

function sanitizeSvgAttrValue(canonAttr, rawValue) {
  const decoded = decodeHtmlEntities(rawValue)
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(decoded)) return null
  const collapsed = decoded.replace(/[\u0000-\u0020]+/g, '').toLowerCase()
  if (/(?:javascript|vbscript):|data:|expression\(/i.test(collapsed)) return null

  if (canonAttr === 'xmlns') {
    return decoded.trim() === 'http://www.w3.org/2000/svg' ? 'http://www.w3.org/2000/svg' : null
  }
  if (canonAttr === 'id') {
    const v = decoded.trim()
    return /^[a-zA-Z_][a-zA-Z0-9_:-]*$/.test(v) ? v : null
  }
  if (canonAttr === 'class') {
    const v = decoded.trim()
    return /^[a-zA-Z_][a-zA-Z0-9_\s-]*$/.test(v) ? v : null
  }
  if (canonAttr === 'style') {
    return sanitizeSvgStyle(decoded)
  }
  if (canonAttr === 'fill' || canonAttr === 'stroke' || canonAttr === 'clip-path' || canonAttr === 'mask') {
    if (/url\s*\(/i.test(decoded)) {
      const v = decoded.trim()
      return /^url\(\s*#[a-zA-Z_][a-zA-Z0-9_:-]*\s*\)$/i.test(v) ? v : null
    }
    return decoded
  }
  if (/url\s*\(/i.test(decoded)) return null
  return decoded
}

function sanitizeSvgAttrList(rawAttrs) {
  const clean = []
  const seen = new Set()
  for (const { name, value } of rawAttrs) {
    const lower = name.toLowerCase()
    if (lower.startsWith('on') || lower === 'href' || lower === 'xlink:href') continue
    const canon = SVG_ALLOWED_ATTRS.get(lower)
    if (!canon || seen.has(canon)) continue
    const safeVal = sanitizeSvgAttrValue(canon, value)
    if (safeVal === null) continue
    seen.add(canon)
    clean.push([canon, safeVal])
  }
  return clean
}

function isAsciiWs(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f'
}

function isTagNameStart(ch) {
  const code = ch.charCodeAt(0)
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

function isTagNameChar(ch) {
  const code = ch.charCodeAt(0)
  return isTagNameStart(ch) || (code >= 48 && code <= 57) || ch === ':' || ch === '_' || ch === '-'
}

function findRawCloseTag(lowerInput, start, tagName) {
  const len = lowerInput.length
  const closeTarget = `</${tagName}`
  let scan = start
  while (scan < len) {
    const hit = lowerInput.indexOf(closeTarget, scan)
    if (hit < 0) return null
    let after = hit + closeTarget.length
    while (after < len && isAsciiWs(lowerInput[after])) after += 1
    if (after < len && lowerInput[after] === '>') {
      return { start: hit, end: after + 1 }
    }
    scan = hit + closeTarget.length
  }
  return null
}

function serializeSvgAst(node) {
  const attrStr = node.attrs.length
    ? ` ${node.attrs.map(([k, v]) => `${k}="${escapeXml(v)}"`).join(' ')}`
    : ''
  if (node.selfClosing && node.children.length === 0) {
    return `<${node.canonTag}${attrStr}/>`
  }
  const inner = node.children.map(child => (
    child.type === 'text' ? escapeXml(child.value) : serializeSvgAst(child)
  )).join('')
  return `<${node.canonTag}${attrStr}>${inner}</${node.canonTag}>`
}

export function sanitizeSvg(svg) {
  if (typeof svg !== 'string') return null
  const input = svg.trim()
  if (!input) return null

  const len = input.length
  const lowerInput = input.toLowerCase()
  const stack = []
  let root = null
  let rootClosed = false
  let i = 0

  const nearestEffectiveParent = () => {
    for (let k = stack.length - 1; k >= 0; k -= 1) {
      if (!stack[k].isUnwrap) return stack[k]
    }
    return null
  }

  while (i < len) {
    if (input[i] !== '<') {
      const start = i
      while (i < len && input[i] !== '<') i += 1
      const text = input.slice(start, i)
      if (!root || rootClosed) {
        if (text.trim()) return null
        continue
      }
      const parent = nearestEffectiveParent()
      if (parent && !parent.drop && SVG_TEXT_TAGS.has(parent.canonTag)) {
        parent.children.push({ type: 'text', value: decodeHtmlEntities(text) })
      }
      continue
    }

    if (input.startsWith('<!--', i)) {
      const end = input.indexOf('-->', i + 4)
      if (end < 0) return null
      i = end + 3
      continue
    }

    if (input.startsWith('<?', i)) {
      if (!root && /^<\?xml(?:\s|\?>)/i.test(input.slice(i))) {
        const end = input.indexOf('?>', i + 2)
        if (end < 0) return null
        i = end + 2
        continue
      }
      return null
    }

    if (input.startsWith('<!', i)) {
      return null
    }

    const isClosing = i + 1 < len && input[i + 1] === '/'
    let j = i + (isClosing ? 2 : 1)
    if (j >= len || !isTagNameStart(input[j])) {
      if (!root || rootClosed) return null
      const parent = nearestEffectiveParent()
      if (parent && !parent.drop && SVG_TEXT_TAGS.has(parent.canonTag)) {
        parent.children.push({ type: 'text', value: '<' })
      }
      i += 1
      continue
    }

    const nameStart = j
    while (j < len && isTagNameChar(input[j])) j += 1
    const lowerTag = input.slice(nameStart, j).toLowerCase()

    if (isClosing) {
      while (j < len && isAsciiWs(input[j])) j += 1
      if (j < len && input[j] === '<') {
        i = j
        continue
      }
      if (j >= len || input[j] !== '>') return null
      i = j + 1

      if (!root || rootClosed || stack.length === 0) return null
      let matchIdx = -1
      for (let k = stack.length - 1; k >= 0; k -= 1) {
        if (stack[k].lowerTag === lowerTag) {
          matchIdx = k
          break
        }
      }
      if (matchIdx < 0) {
        continue
      }
      stack.length = matchIdx
      if (matchIdx === 0) {
        rootClosed = true
      }
      continue
    }

    const attrs = []
    let selfClosing = false
    let abortedAtLt = false

    while (j < len) {
      while (j < len && isAsciiWs(input[j])) j += 1
      if (j >= len) return null
      const ch = input[j]
      if (ch === '<') {
        abortedAtLt = true
        break
      }
      if (ch === '>') {
        j += 1
        break
      }
      if (ch === '/') {
        if (j + 1 < len && input[j + 1] === '>') {
          selfClosing = true
          j += 2
          break
        }
        j += 1
        continue
      }
      if (ch === '=' || ch === '"' || ch === "'") {
        j += 1
        continue
      }

      const attrStart = j
      while (j < len && !isAsciiWs(input[j]) && input[j] !== '=' && input[j] !== '>' && input[j] !== '<' && input[j] !== '"' && input[j] !== "'") {
        if (input[j] === '/' && j + 1 < len && input[j + 1] === '>') break
        if (input[j] === '/' && j > attrStart) break
        j += 1
      }
      const attrName = input.slice(attrStart, j)
      if (!attrName) {
        j += 1
        continue
      }

      while (j < len && isAsciiWs(input[j])) j += 1
      let attrVal = ''
      if (j < len && input[j] === '=') {
        j += 1
        while (j < len && isAsciiWs(input[j])) j += 1
        if (j >= len) return null
        if (input[j] === '"' || input[j] === "'") {
          const quote = input[j]
          j += 1
          const valStart = j
          while (j < len && input[j] !== quote) j += 1
          if (j >= len) return null
          attrVal = input.slice(valStart, j)
          j += 1
        } else {
          const valStart = j
          while (j < len && !isAsciiWs(input[j]) && input[j] !== '>' && input[j] !== '<') {
            if (input[j] === '/' && j + 1 < len && input[j + 1] === '>') break
            j += 1
          }
          attrVal = input.slice(valStart, j)
        }
      }
      attrs.push({ name: attrName, value: attrVal })
    }

    if (abortedAtLt) {
      i = j
      continue
    }

    i = j
    if (rootClosed) return null

    if (!root) {
      if (lowerTag !== 'svg') return null
      root = {
        type: 'element',
        canonTag: 'svg',
        lowerTag: 'svg',
        attrs: sanitizeSvgAttrList(attrs),
        children: [],
        selfClosing,
        drop: false,
        isUnwrap: false,
      }
      if (selfClosing) {
        rootClosed = true
      } else {
        stack.push(root)
      }
      continue
    }

    const parent = stack[stack.length - 1]
    if (!parent) return null

    if (!selfClosing && SVG_RAW_DROP_TAGS.has(lowerTag)) {
      const rawClose = findRawCloseTag(lowerInput, i, lowerTag)
      if (!rawClose) return null
      i = rawClose.end
      continue
    }

    if (parent.drop) {
      if (!selfClosing) {
        stack.push({ lowerTag, drop: true, isUnwrap: false, children: [] })
      }
      continue
    }

    if (SVG_UNWRAP_TAGS.has(lowerTag)) {
      if (!selfClosing) {
        stack.push({ lowerTag, drop: false, isUnwrap: true })
      }
      continue
    }

    const canonTag = SVG_ALLOWED_TAGS.get(lowerTag)
    if (!canonTag) {
      if (!selfClosing) {
        stack.push({ lowerTag, drop: true, isUnwrap: false, children: [] })
      }
      continue
    }

    const node = {
      type: 'element',
      canonTag,
      lowerTag,
      attrs: sanitizeSvgAttrList(attrs),
      children: [],
      selfClosing,
      drop: false,
      isUnwrap: false,
    }
    const targetParent = nearestEffectiveParent()
    if (!targetParent || targetParent.drop) return null
    targetParent.children.push(node)
    if (!selfClosing) {
      stack.push(node)
    }
  }

  if (!root || !rootClosed || stack.length !== 0) return null
  return serializeSvgAst(root)
}
