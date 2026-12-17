import React, { createContext, memo, Children, isValidElement, useContext, useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, Copy, ExternalLink } from 'lucide-react'
import DataTable from './DataTable.jsx'
import { isMissing } from '../presentation.js'
import { parseConservativeNumber } from '../../lib/formatting.js'
import { publicWebUrl, sourceNumber } from '../../lib/presentation.js'
import { usePolaris } from '../insights.jsx'
import { HAS_INLINE_MD_RE, tokenizeInlineCell, updateIncrementalGfmTable, updateStreamingMarkdownBlocks } from '../utils/markdown-tables.js'
import { copyTextToClipboard } from '../utils/clipboard.js'

const REMARK_PLUGINS = [remarkGfm]
const StreamingContext = createContext(false)
const MarkdownHandlersContext = createContext(null)
const TRAILING_PUNCT_RE = /^([。，、；：！？）》】」』.,;:!?]+)/

function textOf(value) {
  return Children.toArray(value).map(child => typeof child === 'string' || typeof child === 'number' ? String(child) : isValidElement(child) ? textOf(child.props.children) : '').join('')
}

function MarkdownTable({ children }) {
  const streaming = useContext(StreamingContext)
  const sections = Children.toArray(children).filter(isValidElement)
  const head = sections.find(s => s.type === 'thead'), body = sections.find(s => s.type === 'tbody')
  const header = Children.toArray(Children.toArray(head?.props.children).find(isValidElement)?.props.children).filter(isValidElement)
  const trs = Children.toArray(body?.props.children).filter(isValidElement)
  const cells = trs.map(tr => Children.toArray(tr.props.children).filter(isValidElement))
  const columns = header.map((cell, i) => {
    const label = textOf(cell.props.children), values = cells.map(row => textOf(row[i]?.props.children)).filter(v => !isMissing(v))
    const key = /关联状态|匹配状态|成绩归属/.test(label) ? 'match_status' : `col${i}`
    const isNumericCol = values.length > 0 && values.every(v => parseConservativeNumber(v, { key, label }) !== null)
    return { key, label, type: isNumericCol ? 'number' : 'string', index: i }
  })
  const rows = cells.map((row, index) => Object.fromEntries([['__index', index], ...columns.map(c => {
    const raw = textOf(row[c.index]?.props.children)
    if (isMissing(raw)) return [c.key, null]
    if (c.type === 'number') {
      const parsed = parseConservativeNumber(raw, c)
      return [c.key, parsed !== null ? parsed : raw]
    }
    return [c.key, raw]
  })]))
  return <div className="markdown-table"><DataTable columns={columns} rows={rows} streaming={streaming} renderCell={(row, column) => cells[row.__index][column.index]?.props.children}/></div>
}

function CodeBlock({ children }) {
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef(null)
  useEffect(() => () => clearTimeout(copyTimer.current), [])
  const code = Children.toArray(children).find(isValidElement), language = code?.props.className?.replace('language-', '') || 'text'
  async function copy() {
    clearTimeout(copyTimer.current)
    const ok = await copyTextToClipboard(textOf(children))
    if (ok) {
      setCopied(true)
      copyTimer.current = setTimeout(() => setCopied(false), 1600)
    } else {
      setCopied(false)
    }
  }
  return <div className="code-block"><div className="code-toolbar"><span>{language}</span><button onClick={copy} aria-label="复制代码">{copied ? <Check size={13}/> : <Copy size={13}/>} {copied ? '已复制' : '复制'}</button></div><pre>{children}</pre></div>
}

// Bold names and per-mentor headings become links to the mentor dossier.
function mentorTarget(children, lookup) {
  if (!lookup) return null
  const text = textOf(children).trim().replace(/[：:]$/, '')
  const match = text.match(/^(?:\d+[.、]\s*)?([\u4e00-\u9fa5·]{2,5})(?:\s*[（(]([^）)]+)[）)])?(?:老师|教授)?$/u)
  return match ? lookup({ name: match[1], college: match[2]?.includes('学院') ? match[2] : undefined }) : null
}

function extractMentorFromElement(el, lookup) {
  if (!el || !lookup) return null
  const text = (el.textContent || '').trim()
  if (!text) return null
  const hit = mentorTarget(text, lookup)
  if (hit) return hit.name
  const cleaned = text.replace(/档案$/, '').trim()
  const hit2 = mentorTarget(cleaned, lookup)
  return hit2 ? hit2.name : null
}

function findCitationMentor(buttonEl, lookup) {
  if (!buttonEl || !lookup) return null
  const block = buttonEl.closest('li, p, tr, blockquote')
  if (block) {
    const links = [...block.querySelectorAll('.mentor-link')]
    if (links.length) {
      let best = null
      for (const link of links) {
        const rel = link.compareDocumentPosition(buttonEl)
        if (rel & Node.DOCUMENT_POSITION_FOLLOWING) best = link
      }
      const chosen = best || links[0]
      const name = extractMentorFromElement(chosen, lookup)
      if (name) return name
    }
  }
  const root = buttonEl.closest('.markdown')
  if (root && block) {
    let cursor = block.closest('.markdown > *') || block
    let steps = 0
    while (cursor && steps < 6) {
      cursor = cursor.previousElementSibling
      steps += 1
      if (!cursor) break
      if (/^H[1-4]$/.test(cursor.tagName)) {
        const name = extractMentorFromElement(cursor, lookup)
        if (name) return name
      }
      const link = cursor.querySelector?.('.mentor-link')
      if (link) {
        const name = extractMentorFromElement(link, lookup)
        if (name) return name
      }
    }
    const allNames = [...new Set([...root.querySelectorAll('.mentor-link')].map(el => extractMentorFromElement(el, lookup)).filter(Boolean))]
    if (allNames.length === 1) return allNames[0]
  }
  return null
}

function StableLink({ href, children }) {
  const handlers = useContext(MarkdownHandlersContext)
  if (href?.startsWith('#source-')) {
    const id = href.slice(8)
    return <button className="inline-citation" title="查看资料来源" aria-label={`查看资料来源 ${sourceNumber(id)}`} onClick={event => {
      const mentor = findCitationMentor(event.currentTarget, handlers?.lookup)
      handlers?.onSources?.(id, mentor ? { mentor } : null)
    }}>{sourceNumber(id)}</button>
  }
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}<ExternalLink size={11}/></a>
}

function isCitationElement(node) {
  return isValidElement(node) && typeof node.props?.href === 'string' && node.props.href.startsWith('#source-')
}

function bindCitationPunctuation(children) {
  const arr = Children.toArray(children)
  if (arr.length < 2) return children
  let changed = false
  const out = []
  for (let i = 0; i < arr.length; i += 1) {
    const cur = arr[i]
    const next = arr[i + 1]
    if (isCitationElement(cur) && typeof next === 'string') {
      const m = next.match(TRAILING_PUNCT_RE)
      if (m) {
        changed = true
        out.push(<span className="cite-nowrap" key={`cnw-${i}`}>{cur}{m[1]}</span>)
        const rest = next.slice(m[1].length)
        if (rest) out.push(rest)
        i += 1
        continue
      }
    }
    out.push(cur)
  }
  return changed ? out : children
}

function makeCitationBoundBlock(Tag) {
  return function CitationBoundBlock({ children }) {
    return <Tag>{bindCitationPunctuation(children)}</Tag>
  }
}

function StableImg({ alt }) {
  return <span className="image-placeholder">{alt || '图片内容'}</span>
}

function StableStrong({ children }) {
  const handlers = useContext(MarkdownHandlersContext)
  const mentor = mentorTarget(children, handlers?.lookup)
  return mentor
    ? <button className="mentor-link" title={`查看${mentor.name}的导师档案`} onClick={() => handlers?.openMentor?.(mentor)}><strong>{children}</strong></button>
    : <strong>{children}</strong>
}

function makeStableHeading(Tag) {
  return function StableHeading({ children }) {
    const handlers = useContext(MarkdownHandlersContext)
    const mentor = mentorTarget(children, handlers?.lookup)
    return <Tag>{children}{mentor && <button className="mentor-link-chip" onClick={() => handlers?.openMentor?.(mentor)} aria-label={`查看${mentor.name}的导师档案`}>档案</button>}</Tag>
  }
}

// Stable module-level renderer mapping so streaming -> complete transitions NEVER remount tables or lose user interaction state.
const STATIC_COMPONENTS = {
  a: StableLink,
  p: makeCitationBoundBlock('p'),
  li: makeCitationBoundBlock('li'),
  table: MarkdownTable,
  pre: CodeBlock,
  img: StableImg,
  strong: StableStrong,
  h2: makeStableHeading('h2'),
  h3: makeStableHeading('h3'),
  h4: makeStableHeading('h4'),
}

function renderInlineTokens(tokens) {
  const nodes = tokens.map((tok, idx) => {
    if (typeof tok === 'string') return tok
    if (tok.type === 'code') return <code key={idx}>{tok.text}</code>
    if (tok.type === 'strong') return <StableStrong key={idx}>{renderInlineTokens(tok.children)}</StableStrong>
    if (tok.type === 'em') return <em key={idx}>{renderInlineTokens(tok.children)}</em>
    if (tok.type === 'del') return <del key={idx}>{renderInlineTokens(tok.children)}</del>
    if (tok.type === 'link') {
      const safeHref = tok.href?.startsWith('#source-') ? tok.href : publicWebUrl(tok.href)
      return safeHref
        ? <StableLink key={idx} href={safeHref}>{renderInlineTokens(tok.children)}</StableLink>
        : <React.Fragment key={idx}>{renderInlineTokens(tok.children)}</React.Fragment>
    }
    return null
  })
  return bindCitationPunctuation(nodes)
}

const IncrementalMarkdownTable = memo(function IncrementalMarkdownTable({ source }) {
  const streaming = useContext(StreamingContext)
  const cacheRef = useRef(null)
  const parsed = useMemo(() => {
    const next = updateIncrementalGfmTable(cacheRef.current, source)
    cacheRef.current = next
    return next
  }, [source])
  const renderCell = useMemo(() => {
    const { rawMatrix } = parsed
    return (row, column) => {
      const raw = rawMatrix[row.__index]?.[column.index]
      if (raw == null) return undefined
      if (!HAS_INLINE_MD_RE.test(raw)) return raw
      return renderInlineTokens(tokenizeInlineCell(raw))
    }
  }, [parsed])
  return <div className="markdown-table"><DataTable columns={parsed.columns} rows={parsed.rows} streaming={streaming} renderCell={renderCell}/></div>
})

const MarkdownBlock = memo(function MarkdownBlock({ type, text }) {
  if (type === 'table') return <IncrementalMarkdownTable source={text} />
  return <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={STATIC_COMPONENTS}>{text}</ReactMarkdown>
})

export default memo(function Markdown({ content, onSources, streaming = false, preserveFilenames }) {
  const { lookup, openMentor } = usePolaris()
  const streamCacheRef = useRef(null)
  const blocks = useMemo(() => {
    const next = updateStreamingMarkdownBlocks(streamCacheRef.current, content, streaming, { preserveFilenames })
    streamCacheRef.current = next
    return next.blocks
  }, [content, streaming, preserveFilenames])
  const handlers = useMemo(() => ({ onSources, lookup, openMentor }), [onSources, lookup, openMentor])
  return (
    <MarkdownHandlersContext.Provider value={handlers}>
      <StreamingContext.Provider value={streaming}>
        <div className="markdown">
          {blocks.map((block, index) => (
            <MarkdownBlock key={index} type={block.type} text={block.text} />
          ))}
        </div>
      </StreamingContext.Provider>
    </MarkdownHandlersContext.Provider>
  )
})
