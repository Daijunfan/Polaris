import { execFile } from 'node:child_process'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import PDFDocument from 'pdfkit'
import { renderHtml } from './html.js'
import { computeTableColumnWeights, distributeColumnWidths, splitWideTable } from './table-layout.js'
import {
  formatCell,
  normalizeExportDocument,
  safeString,
  stripInlineMarkdown,
} from './model.js'

const execFileAsync = promisify(execFile)

import { findBrowserExecutable, findSystemCjkFont, resolveFontFace } from "./pdf-env.js"
export { findBrowserExecutable, findSystemCjkFont, resolveFontFace }

async function renderPdfViaBrowser(html, executablePath, { signal } = {}) {
  if (signal?.aborted) throw new Error('已取消导出')
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'polaris-pdf-'))
  const profileDir = path.join(tmpDir, 'profile')
  const htmlPath = path.join(tmpDir, 'report.html')
  const pdfPath = path.join(tmpDir, 'report.pdf')

  try {
    await fsp.mkdir(profileDir, { recursive: true })
    await fsp.writeFile(htmlPath, html, 'utf8')
    const fileUrl = pathToFileURL(htmlPath).href
    const baseArgs = [
      '--disable-gpu',
      '--no-pdf-header-footer',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-sync',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${profileDir}`,
      `--print-to-pdf=${pdfPath}`,
      fileUrl,
    ]
    let lastExecError = null
    for (const headlessFlag of ['--headless=new', '--headless']) {
      try {
        await execFileAsync(executablePath, [headlessFlag, ...baseArgs], {
          timeout: 25000,
          windowsHide: true,
          maxBuffer: 1024 * 1024 * 4,
          ...(signal ? { signal } : {}),
        })
      } catch (err) {
        lastExecError = err
        if (signal?.aborted) throw err
      }
      const stat = await fsp.stat(pdfPath).catch(() => null)
      if (stat && stat.size >= 100) break
    }
    const pdfBuf = await fsp.readFile(pdfPath).catch(err => {
      throw lastExecError || err
    })
    if (!pdfBuf || pdfBuf.length < 100 || !pdfBuf.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new Error('浏览器未生成有效的 PDF 文件')
    }
    return pdfBuf
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }
}

function wrapTextLines(pdf, text, maxWidth) {
  const paragraphs = safeString(text).replace(/\r\n?/g, '\n').split('\n')
  const lines = []
  for (const para of paragraphs) {
    if (!para) {
      lines.push('')
      continue
    }
    let current = ''
    for (const ch of para) {
      const next = current + ch
      if (current && pdf.widthOfString(next) > maxWidth) {
        lines.push(current)
        current = ch
      } else {
        current = next
      }
    }
    if (current) lines.push(current)
  }
  return lines.length ? lines : ['']
}

async function renderPdfViaPdfkit(doc, { signal = null } = {}) {
  const checkAbort = () => {
    if (signal?.aborted) throw (signal.reason instanceof Error ? signal.reason : new Error('已取消导出'))
  }
  checkAbort()
  const fontPath = findSystemCjkFont()
  const faceName = fontPath ? resolveFontFace(fontPath) : undefined

  return new Promise((resolve, reject) => {
    const pdfTitle = stripInlineMarkdown(doc.title)
    const pdfSubtitle = stripInlineMarkdown(doc.subtitle)
    const pdf = new PDFDocument({
      size: 'A4',
      margins: { top: 44, bottom: 48, left: 40, right: 40 },
      bufferPages: true,
      info: {
        Title: pdfTitle,
        Author: '北极星 Polaris',
        Subject: pdfSubtitle,
      },
    })

    const chunks = []
    pdf.on('data', chunk => chunks.push(chunk))
    pdf.on('end', () => resolve(Buffer.concat(chunks)))
    pdf.on('error', reject)

    try {

    let activeFont = 'Helvetica'
    if (fontPath) {
      try {
        pdf.registerFont('PolarisCJK', fontPath, faceName)
        pdf.font('PolarisCJK')
        activeFont = 'PolarisCJK'
      } catch {
        pdf.font('Helvetica')
      }
    } else {
      pdf.font('Helvetica')
    }

    const pageWidth = pdf.page.width
    const pageHeight = pdf.page.height
    const marginLeft = 40
    const contentWidth = pageWidth - marginLeft * 2
    const pageBottom = pageHeight - 54

    const ensureSpace = needed => {
      if (pdf.y + needed > pageBottom) {
        pdf.addPage()
        pdf.font(activeFont)
      }
    }

    const drawLines = (text, x, width, fontSize, color = '#0f172a', lineGap = 3) => {
      pdf.font(activeFont).fontSize(fontSize).fillColor(color)
      const lines = wrapTextLines(pdf, text, width)
      const lineH = fontSize + lineGap
      for (const line of lines) {
        ensureSpace(lineH + 2)
        pdf.text(line, x, pdf.y, { lineBreak: false })
        pdf.y += lineH
      }
      return lines.length * lineH
    }

    // Banner
    const bannerTop = pdf.y
    pdf.font(activeFont).fontSize(17)
    const titleLines = wrapTextLines(pdf, pdfTitle, contentWidth - 28)
    pdf.font(activeFont).fontSize(9.5)
    const subLines = wrapTextLines(pdf, pdfSubtitle, contentWidth - 28)
    pdf.font(activeFont).fontSize(8.5)
    const filterLines = doc.filtersApplied.length
      ? wrapTextLines(pdf, `筛选：${doc.filtersApplied.map(f => stripInlineMarkdown(f)).join(' · ')}`, contentWidth - 28)
      : []
    const bannerHeight = 28 + titleLines.length * 22 + subLines.length * 14 + (filterLines.length ? filterLines.length * 13 + 4 : 0)

    pdf.save()
    pdf.roundedRect(marginLeft, bannerTop, contentWidth, bannerHeight, 6).fill('#1d4b8f')
    pdf.restore()

    let cursorY = bannerTop + 12
    pdf.font(activeFont).fontSize(9).fillColor('#dbeafe').text('北极星 Polaris · 导出的分析报告', marginLeft + 14, cursorY, { lineBreak: false })
    cursorY += 15
    pdf.font(activeFont).fontSize(16).fillColor('#ffffff')
    for (const line of titleLines) {
      pdf.text(line, marginLeft + 14, cursorY, { lineBreak: false })
      cursorY += 21
    }
    pdf.font(activeFont).fontSize(9.5).fillColor('#e2e8f0')
    for (const line of subLines) {
      pdf.text(line, marginLeft + 14, cursorY, { lineBreak: false })
      cursorY += 14
    }
    if (filterLines.length) {
      cursorY += 2
      pdf.font(activeFont).fontSize(8.5).fillColor('#f8fafc')
      for (const line of filterLines) {
        pdf.text(line, marginLeft + 14, cursorY, { lineBreak: false })
        cursorY += 13
      }
    }
    pdf.y = bannerTop + bannerHeight + 14

    // KPI Summary
    if (doc.summaryCards.length) {
      const cols = Math.min(doc.summaryCards.length, 4)
      const gap = 8
      const cardW = (contentWidth - gap * (cols - 1)) / cols
      const innerCardW = Math.max(24, cardW - 16)
      const overflowDetails = []
      for (let i = 0; i < doc.summaryCards.length; i += cols) {
        checkAbort()
        const slice = doc.summaryCards.slice(i, i + cols)
        const cardMeta = slice.map(card => {
          const cleanLabel = stripInlineMarkdown(card.label)
          const cleanValue = stripInlineMarkdown(card.value)
          const allLabelLines = wrapTextLines(pdf.font(activeFont).fontSize(8.5), cleanLabel, innerCardW)
          const labelLines = allLabelLines.length > 2
            ? [allLabelLines[0], `${allLabelLines[1].slice(0, Math.max(1, allLabelLines[1].length - 1))}…`]
            : allLabelLines
          const allValueLines = wrapTextLines(pdf.font(activeFont).fontSize(10.5), cleanValue, innerCardW)
          let valueLines = allValueLines
          if (allValueLines.length > 3) {
            valueLines = [...allValueLines.slice(0, 2), `${allValueLines[2].slice(0, Math.max(1, allValueLines[2].length - 1))}…`]
            overflowDetails.push({ label: cleanLabel, value: cleanValue })
          }
          return { labelLines, valueLines, h: 14 + labelLines.length * 11 + valueLines.length * 14 }
        })
        const cardH = Math.max(40, ...cardMeta.map(m => m.h))
        ensureSpace(cardH + 8)
        const rowY = pdf.y
        cardMeta.forEach((meta, idx) => {
          const cx = marginLeft + idx * (cardW + gap)
          pdf.save()
          pdf.roundedRect(cx, rowY, cardW, cardH, 4).fillAndStroke('#f8fafc', '#e2e8f0')
          pdf.restore()
          let ty = rowY + 7
          pdf.font(activeFont).fontSize(8.5).fillColor('#475569')
          for (const ln of meta.labelLines) {
            pdf.text(ln, cx + 8, ty, { lineBreak: false })
            ty += 11
          }
          ty += 2
          pdf.font(activeFont).fontSize(10.5).fillColor('#1d4b8f')
          for (const ln of meta.valueLines) {
            pdf.text(ln, cx + 8, ty, { lineBreak: false })
            ty += 14
          }
        })
        pdf.y = rowY + cardH + 8
      }
      if (overflowDetails.length) {
        for (const item of overflowDetails) {
          checkAbort()
          drawLines(`${item.label}（完整内容）：${item.value}`, marginLeft + 4, contentWidth - 8, 9, '#334155', 3)
          pdf.y += 2
        }
      }
      pdf.y += 4
    }

    const renderedTables = new Set()

    const drawPdfTable = (rawTable, { omitTitle = false } = {}) => {
      const subTables = splitWideTable(rawTable, { maxCols: 7 })
      for (let partIdx = 0; partIdx < subTables.length; partIdx += 1) {
        const table = subTables[partIdx]
        const cols = table.columns || []
        const rows = table.rows || []
        if (!cols.length) continue

        if (table.title && !(partIdx === 0 && omitTitle)) {
          ensureSpace(26)
          drawLines(stripInlineMarkdown(table.title), marginLeft, contentWidth, 11, '#1d4b8f', 4)
        }
        if (table.description) {
          drawLines(stripInlineMarkdown(table.description), marginLeft, contentWidth, 8.5, '#64748b', 3)
        }

        const weights = computeTableColumnWeights(cols, rows, formatCell, stripInlineMarkdown, { sampleSize: 15, maxWeight: 26 })
        const colWidths = distributeColumnWidths(weights, contentWidth, 36)

        const fontSize = cols.length > 6 ? 8 : 8.5
        const lineH = fontSize + 3

        const drawHeaderRow = () => {
          const headerWrapped = cols.map((col, idx) =>
            wrapTextLines(pdf.font(activeFont).fontSize(fontSize), stripInlineMarkdown(safeString(col.label) || safeString(col.key)), colWidths[idx] - 8),
          )
          const hLines = Math.max(...headerWrapped.map(l => l.length), 1)
          const rowH = hLines * lineH + 8
          ensureSpace(rowH + 14)
          const startY = pdf.y
          let x = marginLeft
          cols.forEach((_, idx) => {
            pdf.save()
            pdf.rect(x, startY, colWidths[idx], rowH).fillAndStroke('#edf4ff', '#cbd5e1')
            pdf.restore()
            pdf.font(activeFont).fontSize(fontSize).fillColor('#1d4b8f')
            headerWrapped[idx].forEach((ln, lIdx) => {
              pdf.text(ln, x + 4, startY + 4 + lIdx * lineH, { lineBreak: false })
            })
            x += colWidths[idx]
          })
          pdf.y = startY + rowH
        }

        drawHeaderRow()

        for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
          const rowObj = rows[rIdx] || {}
          pdf.font(activeFont).fontSize(fontSize)
          const cellWrapped = cols.map((col, idx) =>
            wrapTextLines(pdf, stripInlineMarkdown(formatCell(Object.hasOwn(rowObj, col.key) ? rowObj[col.key] : null, col)), Math.max(12, colWidths[idx] - 8)),
          )
          const totalLines = Math.max(...cellWrapped.map(l => l.length), 1)
          const bg = rIdx % 2 === 1 ? '#f8fafc' : '#ffffff'
          let lineOffset = 0

          while (lineOffset < totalLines) {
            const remainingLines = totalLines - lineOffset
            const neededFullH = remainingLines * lineH + 8
            const availableH = pageBottom - pdf.y
            const minSliceH = lineH + 10

            if (availableH < minSliceH || (lineOffset === 0 && neededFullH <= 180 && pdf.y + neededFullH > pageBottom)) {
              pdf.addPage()
              pdf.font(activeFont)
              drawHeaderRow()
            }

            const fitLines = Math.max(1, Math.floor((pageBottom - pdf.y - 8) / lineH))
            const sliceLines = Math.min(remainingLines, fitLines)
            const rowH = sliceLines * lineH + 8
            const startY = pdf.y
            let x = marginLeft
            cols.forEach((_, idx) => {
              pdf.save()
              pdf.rect(x, startY, colWidths[idx], rowH).fillAndStroke(bg, '#cbd5e1')
              pdf.restore()
              pdf.font(activeFont).fontSize(fontSize).fillColor('#0f172a')
              const linesForCell = cellWrapped[idx].slice(lineOffset, lineOffset + sliceLines)
              if (lineOffset > 0 && idx === 0 && !linesForCell.length && cellWrapped[0][0]) {
                const contLines = wrapTextLines(pdf, `${cellWrapped[0][0]}（续）`, Math.max(12, colWidths[0] - 8)).slice(0, sliceLines)
                pdf.fillColor('#64748b')
                contLines.forEach((ln, lIdx) => {
                  pdf.text(ln, x + 4, startY + 4 + lIdx * lineH, { lineBreak: false })
                })
              } else {
                linesForCell.forEach((ln, lIdx) => {
                  pdf.text(ln, x + 4, startY + 4 + lIdx * lineH, { lineBreak: false })
                })
              }
              x += colWidths[idx]
            })
            pdf.y = startY + rowH
            lineOffset += sliceLines
          }
        }
        pdf.y += 10
      }
    }

    for (const sec of doc.sections) {
      checkAbort()
      if (sec.heading) {
        ensureSpace(26)
        pdf.y += 4
        drawLines(stripInlineMarkdown(sec.heading), marginLeft, contentWidth, sec.level === 3 ? 11.5 : 13, sec.level === 3 ? '#0f172a' : '#1d4b8f', 4)
      }
      if (sec.badges?.length) {
        drawLines(sec.badges.map(b => `[${stripInlineMarkdown(b.label)}]`).join('  '), marginLeft, contentWidth, 9, '#334155', 3)
      }
      if (sec.callout) {
        const text = `${sec.callout.title ? `${stripInlineMarkdown(sec.callout.title)}：` : ''}${stripInlineMarkdown(sec.callout.text)}`
        const color = sec.callout.tone === 'bad' ? '#b42318' : sec.callout.tone === 'good' ? '#146c43' : '#1d4b8f'
        drawLines(text, marginLeft + 8, contentWidth - 16, 9.5, color, 3)
        pdf.y += 4
      }
      if (sec.quote) {
        drawLines(`“${stripInlineMarkdown(sec.quote)}”`, marginLeft + 8, contentWidth - 16, 9.5, '#475569', 3)
        pdf.y += 4
      }
      for (const kv of sec.kvPairs || []) {
        drawLines(`${stripInlineMarkdown(kv.label)}：${stripInlineMarkdown(kv.value)}`, marginLeft + 4, contentWidth - 8, 9.5, '#1e293b', 3)
      }
      for (const p of sec.paragraphs || []) {
        drawLines(stripInlineMarkdown(p), marginLeft, contentWidth, 9.5, '#1e293b', 3.5)
        pdf.y += 3
      }
      for (const b of sec.bullets || []) {
        drawLines(`• ${stripInlineMarkdown(b)}`, marginLeft + 6, contentWidth - 10, 9.5, '#1e293b', 3)
      }
      const secTables = sec.tables?.length ? sec.tables : sec.table ? [sec.table] : []
      const secHeadingClean = sec.heading ? stripInlineMarkdown(sec.heading).trim() : ''
      for (const tbl of secTables) {
        renderedTables.add(tbl)
        const omitTitle = Boolean(secHeadingClean && tbl.title && stripInlineMarkdown(tbl.title).trim() === secHeadingClean)
        drawPdfTable(tbl, { omitTitle })
      }
    }

    for (const table of doc.tables) {
      checkAbort()
      if (renderedTables.has(table) || table.excelOnly) continue
      drawPdfTable(table)
    }

    if (doc.sources.length) {
      ensureSpace(30)
      drawLines('资料来源', marginLeft, contentWidth, 12, '#1d4b8f', 4)
      for (const src of doc.sources) {
        const line = `[${src.number}] ${stripInlineMarkdown(src.title)}${src.safeUrl ? ` (${src.safeUrl})` : ''}`
        drawLines(line, marginLeft, contentWidth, 8.5, '#475569', 3)
      }
    }

    // Footer page numbers on all buffered pages
    const range = pdf.bufferedPageRange()
    for (let i = range.start; i < range.start + range.count; i += 1) {
      pdf.switchToPage(i)
      const footerY = pageHeight - 30
      pdf.font(activeFont).fontSize(8.5).fillColor('#64748b')
      pdf.text('北极星 Polaris', marginLeft, footerY, { lineBreak: false })
      const pageLabel = `第 ${i + 1} / ${range.count} 页`
      const labelW = pdf.widthOfString(pageLabel)
      pdf.text(pageLabel, pageWidth - marginLeft - labelW, footerY, { lineBreak: false })
    }

    checkAbort()
    pdf.end()
    } catch (err) {
      try { pdf.destroy() } catch {}
      reject(err)
    }
  })
}

export async function renderPdf(docInput, options = {}) {
  const safeOptions = options && typeof options === 'object' && !Array.isArray(options) ? options : {}
  const signal = safeOptions.signal || null
  if (signal?.aborted) throw new Error('已取消导出')
  const engine = safeString(safeOptions.engine).trim() || 'auto'
  const preHtml = typeof safeOptions.preRenderedHtml === 'string' && safeOptions.preRenderedHtml.length > 0 ? safeOptions.preRenderedHtml : null
  const preTitle = typeof safeOptions.preRenderedTitle === 'string' ? safeOptions.preRenderedTitle : null
  const doc = (preHtml || docInput == null) ? null : (safeOptions._alreadyNormalized ? docInput : normalizeExportDocument(docInput))
  const html = preHtml || (doc ? renderHtml(doc, { _alreadyNormalized: true }) : '')
  const pdfTitle = preTitle ?? stripInlineMarkdown(doc?.title || docInput?.title || '北极星报告')

  if (engine !== 'pdfkit' && typeof globalThis.__polarisPrintHtmlToPdf === 'function') {
    try {
      const hooked = await globalThis.__polarisPrintHtmlToPdf(html, { title: pdfTitle, doc: doc || docInput, options: safeOptions, signal })
      if (hooked && hooked.length > 0) {
        return Buffer.from(hooked)
      }
    } catch (err) {
      if (signal?.aborted || engine === 'electron') throw err
    }
  }

  if (engine === 'browser' || engine === 'auto') {
    if (signal?.aborted) throw new Error('已取消导出')
    const exe = findBrowserExecutable()
    if (exe) {
      try {
        return await renderPdfViaBrowser(html, exe, { signal })
      } catch (err) {
        if (signal?.aborted || engine === 'browser') throw err
      }
    } else if (engine === 'browser') {
      throw new Error('未检测到可用的 Chrome / Edge / Chromium 浏览器用于打印 PDF')
    }
  }

  if (signal?.aborted) throw new Error('已取消导出')
  let fallbackDoc = doc
  if (!fallbackDoc && docInput) {
    fallbackDoc = safeOptions._alreadyNormalized ? docInput : normalizeExportDocument(docInput)
  }
  if (!fallbackDoc && typeof safeOptions.resolveDocument === 'function') {
    const resolved = await safeOptions.resolveDocument()
    if (signal?.aborted) throw new Error('已取消导出')
    fallbackDoc = resolved ? normalizeExportDocument(resolved) : null
  }
  if (!fallbackDoc) {
    throw new Error('PDF 渲染降级失败：缺少原始文档内容，请重试导出')
  }
  return renderPdfViaPdfkit(fallbackDoc, { signal })
}
