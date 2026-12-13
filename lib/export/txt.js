import { APP_EN, APP_NAME } from '../brand.js'
import { displayWidth } from '../formatting.js'
import { formatCell, normalizeExportDocument, safeString, stripInlineMarkdown } from './model.js'

const RULE_MAJOR = '========================================================================'
const RULE_MINOR = '------------------------------------------------------------------------'

function padRight(text, targetWidth) {
  const s = safeString(text)
  const pad = Math.max(0, targetWidth - displayWidth(s))
  return s + ' '.repeat(pad)
}

function padLeft(text, targetWidth) {
  const s = safeString(text)
  const pad = Math.max(0, targetWidth - displayWidth(s))
  return ' '.repeat(pad) + s
}

function cleanPlain(value) {
  return stripInlineMarkdown(safeString(value)).replace(/\r\n?/g, '\n').trim()
}

function renderTxtTable(table, { omitTitle = false } = {}) {
  const cols = table.columns || []
  const rows = table.rows || []
  if (!cols.length) return ''

  const blocks = []
  if (table.title && !omitTitle) {
    const headLine = cleanPlain(table.title)
    blocks.push(table.description ? `[${headLine}] ${cleanPlain(table.description)}` : `[${headLine}]`)
  } else if (table.description) {
    blocks.push(cleanPlain(table.description))
  }

  if (!rows.length) {
    blocks.push('  （暂无数据记录）')
    return blocks.join('\n')
  }

  const headers = cols.map(c => cleanPlain(c.label || c.key))
  const matrix = rows.map(row =>
    cols.map(col => cleanPlain(formatCell(row && Object.hasOwn(row, col.key) ? row[col.key] : null, col))),
  )

  const colWidths = cols.map((_, idx) => {
    const headW = displayWidth(headers[idx])
    const maxCellW = Math.max(...matrix.map(r => displayWidth(r[idx])), 0)
    return Math.max(headW, maxCellW)
  })
  const hasMultiline = matrix.some(r => r.some(cell => cell.includes('\n')))
  const totalWidth = colWidths.reduce((sum, w) => sum + w, 0) + cols.length * 3 + 1
  const useCompactGrid = cols.length <= 5 && !hasMultiline && colWidths.every(w => w <= 26) && totalWidth <= 96

  if (useCompactGrid) {
    const headerRow = `| ${cols.map((c, idx) => (c.numeric ? padLeft(headers[idx], colWidths[idx]) : padRight(headers[idx], colWidths[idx]))).join(' | ')} |`
    const dividerRow = `|-${colWidths.map(w => '-'.repeat(Math.max(2, w))).join('-|-')}-|`
    const bodyRows = matrix.map(
      r => `| ${cols.map((c, idx) => (c.numeric ? padLeft(r[idx], colWidths[idx]) : padRight(r[idx], colWidths[idx]))).join(' | ')} |`,
    )
    blocks.push([headerRow, dividerRow, ...bodyRows].join('\n'))
    return blocks.join('\n')
  }

  // Structured numbered cards for wide or multiline tables so Notepad / TextEdit / mobile remain crisp and readable.
  const nameIdx = cols.findIndex(c => /^(?:name|mentor_name|student_name)$/.test(c.key) || /^(?:导师|姓名|学生姓名)$/.test(headers[cols.indexOf(c)]))
  const collegeIdx = cols.findIndex(c => c.key === 'college' || headers[cols.indexOf(c)] === '学院')

  const entries = matrix.map((cells, rIdx) => {
    const primary = nameIdx >= 0 && cells[nameIdx] && cells[nameIdx] !== '—' ? cells[nameIdx] : ''
    const sub = collegeIdx >= 0 && collegeIdx !== nameIdx && cells[collegeIdx] && cells[collegeIdx] !== '—' ? cells[collegeIdx] : ''
    const titleBits = [primary, sub].filter(Boolean).join(' · ')
    const entryLines = [titleBits ? `${rIdx + 1}. ${titleBits}` : `第 ${rIdx + 1} 条`]
    for (let cIdx = 0; cIdx < cols.length; cIdx += 1) {
      if (titleBits && (cIdx === nameIdx || cIdx === collegeIdx)) continue
      const val = cells[cIdx]
      if (!val || val === '—') continue
      const indented = val.split('\n').map((ln, idx) => (idx === 0 ? ln : `      ${ln}`)).join('\n')
      entryLines.push(`   ${headers[cIdx]}：${indented}`)
    }
    return entryLines.join('\n')
  })

  blocks.push(entries.join('\n\n'))
  return blocks.join('\n')
}

export function renderTxt(docInput, options = {}) {
  const doc = options?._alreadyNormalized ? docInput : normalizeExportDocument(docInput)
  const parts = []
  const renderedTables = new Set()

  const headerLines = [
    RULE_MAJOR,
    `${APP_NAME} ${APP_EN} · 导出的研究与选导报告`,
    cleanPlain(doc.title),
  ]
  if (doc.subtitle) headerLines.push(cleanPlain(doc.subtitle))
  if (doc.filtersApplied.length) {
    headerLines.push(`筛选条件：${doc.filtersApplied.map(cleanPlain).filter(Boolean).join(' · ')}`)
  }
  headerLines.push(RULE_MAJOR)
  parts.push(headerLines.join('\n'))

  if (doc.summaryCards.length) {
    const cardLines = ['【核心指标】']
    for (const card of doc.summaryCards) {
      cardLines.push(`  • ${cleanPlain(card.label)}：${cleanPlain(card.value)}`)
    }
    parts.push(cardLines.join('\n'))
  }

  for (const sec of doc.sections) {
    const secLines = []
    if (sec.heading) {
      const heading = cleanPlain(sec.heading)
      if (sec.level === 3) {
        secLines.push(`▸ ${heading}`)
      } else {
        secLines.push(`【${heading}】`)
        secLines.push(RULE_MINOR)
      }
    }
    if (sec.badges?.length) {
      secLines.push(`标签：${sec.badges.map(b => `[${cleanPlain(b.label)}]`).join(' ')}`)
    }
    if (sec.callout) {
      const title = cleanPlain(sec.callout.title || '提示')
      const text = cleanPlain(sec.callout.text)
      secLines.push(`※ ${title}：${text}`)
    }
    if (sec.quote) {
      secLines.push(`“${cleanPlain(sec.quote)}”`)
    }
    if (sec.kvPairs?.length) {
      for (const kv of sec.kvPairs) {
        const val = cleanPlain(kv.value).split('\n').map((ln, idx) => (idx === 0 ? ln : `    ${ln}`)).join('\n')
        secLines.push(`  • ${cleanPlain(kv.label)}：${val}`)
      }
    }
    for (const p of sec.paragraphs || []) {
      const cleaned = cleanPlain(p)
      if (cleaned) secLines.push(cleaned)
    }
    if (sec.bullets?.length) {
      for (const b of sec.bullets) {
        const cleaned = cleanPlain(b)
        if (cleaned) secLines.push(`  - ${cleaned}`)
      }
    }
    const secTables = sec.tables?.length ? sec.tables : sec.table ? [sec.table] : []
    const secHeadingClean = sec.heading ? cleanPlain(sec.heading) : ''
    for (const tbl of secTables) {
      renderedTables.add(tbl)
      const omitTitle = Boolean(secHeadingClean && tbl.title && cleanPlain(tbl.title) === secHeadingClean)
      const txtTbl = renderTxtTable(tbl, { omitTitle })
      if (txtTbl) secLines.push(txtTbl)
    }
    if (secLines.length) parts.push(secLines.join('\n'))
  }

  const extraTables = doc.tables.filter(t => !renderedTables.has(t) && !t.excelOnly)
  for (const table of extraTables) {
    const txtTbl = renderTxtTable(table)
    if (txtTbl) parts.push(txtTbl)
  }

  if (doc.sources.length) {
    const srcLines = ['【资料来源】', RULE_MINOR]
    for (const src of doc.sources) {
      const cleanTitle = cleanPlain(src.title)
      const meta = [safeString(src.kind), safeString(src.publisher), safeString(src.published_at) || safeString(src.year)]
        .map(cleanPlain)
        .filter(Boolean)
        .join(' · ')
      const urlPart = src.safeUrl ? ` (${src.safeUrl})` : ''
      srcLines.push(`[${src.number}] ${cleanTitle}${meta ? ` · ${meta}` : ''}${urlPart}`)
    }
    parts.push(srcLines.join('\n'))
  }

  parts.push(`${RULE_MINOR}\n由 ${APP_NAME} ${APP_EN} 本地导出 · 仅供选导参考`)

  // Use Windows/macOS universal CRLF line endings for crisp opening in Notepad and TextEdit alike.
  return parts.filter(Boolean).join('\n\n').replace(/\r?\n/g, '\r\n') + '\r\n'
}
