import {APP_NAME} from '../lib/brand.js'
import {publicText,publicArtifact,ordinalColumn,mentorRanking} from '../lib/presentation.js'
import {answerPolicy,requestedExclusions,narrativeRequested} from '../lib/answer-policy.js'
import {
  NON_TABLE_PREFIX_RE,
  POTENTIAL_DIVIDER_PREFIX_RE,
  splitGfmCells,
  isGfmTableStart,
  isGfmTableRow,
} from '../lib/gfm-table.js'

export function deliveryMessages(chat,assistant,plan,personalConditions=[],evidence=[]) {
  const question=chat.latestUserText||chat.messages.findLast(message=>message.role==='user')?.content
  const mail=/邮件|写信/.test(question||'')
  const preserveFilenames=(assistant.files||[]).map(file=>file?.name).filter(Boolean)
  const operations=(assistant.tools||[])
    .filter(tool=>(
      (tool.name==='export_file'&&(tool.status==='complete'||tool.status==='error'))
      || (tool.name==='workspace'&&tool.status==='complete'&&!['read','analyze','scenario'].includes(tool.args?.action))
    ))
    .map(tool=>tool.name==='export_file'
      ? {action:'export_file',format:tool.args?.format,status:tool.status,result:tool.summary,...(tool.result?.items?.length?{items_preview:tool.result.items}:{}) }
      : {action:tool.args.action,result:tool.summary})
  const exportItemsByFormat=new Map(
    (assistant.tools||[])
      .filter(tool=>tool.name==='export_file'&&tool.status==='complete'&&tool.result?.items?.length)
      .map(tool=>[String(tool.args?.format||'').toLowerCase(),tool.result.items])
  )
  const generatedFiles=(assistant.files||[]).map(file=>{
    const items=exportItemsByFormat.get(String(file.format||'').toLowerCase())
    return {
      name:file.name,
      format:String(file.format||'').toUpperCase(),
      ...(Number.isFinite(file.count)?{count:file.count}:{}),
      ...(file.kind?{kind:file.kind}:{}),
      ...(file.title?{title:file.title}:{}),
      ...(items?.length?{items_preview:items}:{}),
    }
  })
  const fileOnly=generatedFiles.length>0&&/给我文件即可|只(?:要|给|需)[^。！？\n]{0,10}(?:文件|下载)/.test(question||'')
  if(fileOnly){evidence=[];personalConditions=[];plan=''}
  const record=row=>Object.fromEntries(Object.entries(row).filter(([key,value])=>value!=null&&value!==''||key==='group_context'))
  evidence=evidence.map(packet=>({...packet,rows:packet.rows?.map(record)}))
  if(mail){
    const fields=new Set(['name','contact_email','research_areas','personal_directions','url'])
    evidence=evidence.map(packet=>({...packet,columns:packet.columns?.filter(column=>fields.has(column.key)),rows:packet.rows?.map(row=>Object.fromEntries(Object.entries(row).filter(([key])=>fields.has(key))))})).filter(packet=>packet.rows?.some(row=>Object.keys(row).length))
    personalConditions=[]
  }
  const tables=assistant.artifacts.map(artifact=>publicArtifact(artifact,{question})).filter(Boolean)
  const recommendations=tables.filter(view=>view.purpose==='recommendation'||mentorRanking(view))
  const selectedOnly=recommendations.length>0&&!requestedExclusions(question)
  const selected=recommendations.flatMap(view=>view.rows.map(row=>({name:row.name||row.mentor_name,college:row.college})))
  const conditions=selectedOnly?personalConditions.filter(note=>selected.some(row=>row.name===note.name&&row.college===note.college)):personalConditions
  const summarized=selectedOnly&&recommendations.length===tables.length&&recommendations.every(view=>view.columns.some(column=>column.key==='assistant_note'))
  const selectionPolicy='\n每条事实引用其所在行source_ids或personal_conditions.source_ids中的实际来源编号。'+(selectedOnly?'\n本轮只交付selected_mentors中的入选导师及相关条件，图表已完整展示名单。概括选择差别，不介绍未入选对象、排除理由或筛选经过。':'')+(tables.length?'\n同一份表格由界面展示一次，且所有推荐卡片、对比表与图表都渲染在本段正文上方；提及它们时请写“见上方名单/表格/图表”，不要写“见下表”“如下表”或“见下方表格/图表”。已有图表之外的问题用文字回答。':'')+'\n严禁输出 <details>、<summary> 等任何原始 HTML 标签。'
  const exportPolicy=generatedFiles.length
    ? '\n本轮系统已真实生成 generated_files 中的文件，界面会在本条答复下方直接展示文件卡片（支持双击卡片直接打开，或点击“打开/下载”）。务必直接简短确认已生成的文件名、格式与包含范围（可点出主要包含对象），提醒用户双击卡片可直接打开或点击下载；严禁声称无法生成、无法导出、不支持导出或没有导出功能，也不要为了替代文件而手写重复或空白的 Markdown 表格。'
    : operations.some(op=>op.action==='export_file'&&op.status==='error')
      ? '\n本轮导出工具返回了明确错误，请按 operation_results 中的实际原因简洁说明（如暂不支持 PPT/PPTX），并告知可直接导出 Excel(.xlsx)、PDF(.pdf)、Word(.docx)、Markdown(.md) 或纯文本(.txt)。'
      : ''
  const summaryPolicy=(generatedFiles.length&&!tables.length?'文件已真实生成并由界面在答复下方展示可打开/下载卡片。正文只用一两句自然简洁的话确认生成的文件名、格式与包含范围即可，不重复手写整张表格，也不复述完整档案。':summarized?'图表已逐人展示要点。正文只用两三句话概括最关键的选择差别，保持图表内的顺序。':tables.length?'数据与条件已在图表中展示。正文补充两三句最有用的结论，保持表内顺序。':'围绕所问内容，用一至三段简短自然的文字直接回答。')+'以上为默认详略；用户已指定结构、逐人长评或完整报告时，按用户要求完整展开，不受默认段数限制。'
  const contextPolicy='沿用已明确的分数、学院、人数和学位要求，最新变更优先；区分希望与硬条件。个人招生、名额及指导条件只在报考适配问题中使用。数据年份、专业和范围以标题或短标签表达。邮件中使用实际导师邮箱和方向；用户尚未提供的身份、年份、学院和经历用空位表示。用户明确要求逐个、逐人或每位详细分析时，按名单顺序，用三级Markdown标题写每位导师姓名，分别用要点展开各人已有的具体安排。解释方法或完整成品按其要求展开。比较多位导师时，每项条件对应实际记录的导师，合并概括只采用这些人的共有条件。'+(operations.length?'工作台与导出操作以 operation_results 和 generated_files 为准，简短确认实际执行的内容与数量。生成的文件与报告由界面提供打开和下载入口，确认生成时不逐人复述报告内容。操作确认本身不引用网页，空备注直接省略；用户未要求导师介绍时不重复介绍老师。':'')+exportPolicy
  const mailPolicy=mail?'邮件仅含收件人、主题、两三段信正文和署名。正文只写用户已给的初试信息、研究兴趣和交流意愿；未提供的院校、专业、报考时间、经历直接省略，署名缺项用空位，不列个人资料填写表。发信人信息只取sender_request，教师资料只用于老师姓名、公开邮箱和方向，个人方向优先。附件只在用户指定时列出。':''
  const keepPlan=Boolean(plan)&&!mail&&!tables.length&&(!evidence.length||generatedFiles.length>0)
  return [
    {role:'system',content:'你是'+APP_NAME+'，现在向用户交付最终答复。只使用已准备的事实、图表、已生成文件和来源，直接陈述业务结果。图表是最终名单、顺序和数值，分类各自保持表内顺序。引用放在相关事实旁。'+(mail?'':'来源引用采用 [S1] 格式，编号取所给来源的id。')+'图表中的字段和逐人要点由界面展示，正文补充影响选择的关键差别；用自然文字，不输出写作要求、提纲标签或执行说明。\n'+answerPolicy+'\n'+contextPolicy+selectionPolicy+'\n'+summaryPolicy+'\n'+mailPolicy},
    {role:'user',content:JSON.stringify({question,generated_files:generatedFiles.length?generatedFiles:undefined,operation_results:operations.length?operations:undefined,sender_request:mail?(/留空|空白|占位/.test(question)?question:chat.messages.filter(message=>message.role==='user').slice(-8).map(message=>message.content)):undefined,selected_mentors:selectedOnly?selected:undefined,recent_requests:mail&&/留空|空白|占位/.test(question)?[question]:chat.messages.filter(message=>message.role==='user').slice(-8).map(message=>message.content),personal_conditions:summarized?undefined:conditions,already_delivered:assistant.content||undefined,evidence:evidence.length?evidence:undefined,approved_plan:keepPlan?publicText(plan,{tables,question,preserveFilenames}):undefined,visualizations:mail?[]:tables.map(view=>{const order=view.columns.find(ordinalColumn);return {title:view.title,description:view.description,type:view.type,row_count:view.rows.length,colleges:[...new Set(view.rows.map(row=>row.college).filter(Boolean))],...(order&&view.rows.length?{order_range:[view.rows[0][order.key],view.rows.at(-1)[order.key]]}:{}),columns:view.columns.filter(column=>!summarized||['name','mentor_name','college','assistant_note'].includes(column.key)).map(({key,label})=>({key,label})),preview_rows:view.rows.slice(0,narrativeRequested(question)?view.rows.length:6).map(row=>record(summarized?Object.fromEntries(Object.entries(row).filter(([key])=>['name','mentor_name','college','assistant_note'].includes(key))):row)),sources:view.sources.map(({id,title,kind})=>({id,title,kind}))}})})},
  ]
}

// Hold only genuinely retraction-prone defensive caveats, rank declarations, or unfinished protocol/markdown.
// Never hold ordinary Chinese prose starting with 如果/若/另外/组内/以上/上述 unless a defensive trigger follows.
const SENTENCE_HOLD_RE = /(?:如需核实|如果(?:以上|上述|有出入|需要?核)|如果.{0,10}(?:有出入|出入|误差|核实|自行|咨询|确认)|若.{0,8}(?:有出入|出入|误差|核实|自行|咨询)|以上(?:信息|内容|数据|结果)?(?:仅供|如有|有出入|仍需|请|需)?$|上述(?:信息|内容|数据|结果)?(?:仅供|如有|有出入|仍需|请|需)?$|以上(?:信息|内容|数据|结果)?(?:仅供|如有|有出入|仍需|请|需)|上述(?:信息|内容|数据|结果)?(?:仅供|如有|有出入|仍需|请|需)|另外.{0,8}(?:需核实|请核实|自行核实|仅供参考)|组内共性|八组|有出入|统一带|未经|尚未|未能|未获|真实性|准确性|仅供|仍需|不自动|不套用|联系顺序|推荐顺序|综合顺序|优先顺序|排序顺序|自行核|向.{0,10}核|联系.{0,10}核|咨询.{0,8}核|建议(?:联系|向|自行|核实|咨询|确认)|请(?:联系|向|自行|核实|咨询|确认)|需要(?:联系|向|自行|核实|咨询|确认))/u
const CLAUSE_RISK_RE = /(?:记录|资料|评价|信息|原文|没有|未|暂无|无记录|样本|并非|不是|不等于|不代表|评分|评价分数|随信|随附|附件|附上|维护者|个人培养|模型接口|按原文|导师评价|初试结果|复试结果|自行核|核实|仅供参考|仅供)/gu
const EXCLUDED_HEADING_PREFIX_RE = /^\s*(?:#{1,6}\s*|[-*+]\s+)?(?:\*\*)?(?:未(?:选|入|推)?|落(?:选)?|排(?:除)?)/u
const BULLET_LINE_RE = /^\s*[-*+]\s+/u
const BULLET_COLON_RE = /^\s*[-*+]\s*(?:\*\*)?[^：:\n]{1,16}(?:\*\*)?[：:]/u
const BARE_BOLD_BULLET_RE = /^\s*[-*+]\s+\*\*[^*\n]+\*\*\s*$/u
const UNSAFE_PROTOCOL_RE = /(?:<)?[｜|]{1,2}DSML|<[｜|]{0,2}(?:DSML)?|<\/?(?:details|summary|div|span|section|article|table|thead|tbody|tr|th|td|br|hr|p)\b|\{\{|```|https?:\/\/|file:\/\/|\/(?:Users|home|tmp|var|private|workspace|api)\//i
const SAFE_PUBLIC_LINK_RE = /\[[^\]]+\]\(https?:\/\/(?!(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|\)|$))[^)\s]+\)/gi
const HOLD_LEAD_CHAR_RE = /^[以上如若仅自建需请未尚真准仍联推综优排向咨无暂非并随附维模按]/u
const STANDALONE_TABLE_HEADER_STEM_RE = /^(?:序号|推荐序|排名|名次|导师(?:姓名)?|姓名|学生(?:姓名)?|学院|院系|专业|方向|研究方向|评分|维度|指标|项目|对比项|类别|名称|字段)\s*$/u

function maskSafePublicLinks(text) {
  if (!text || text.indexOf('](') < 0) return text
  return text.replace(SAFE_PUBLIC_LINK_RE, m => ' '.repeat(m.length))
}

function stripUnorderedStarBullet(text) {
  return text.replace(/(^|\n)([ \t]*)\*([ \t]+)/g, '$1$2 $3')
}

function hasBalancedInlineMarkdown(text) {
  const backticks = [...text.matchAll(/`/g)]
  if (backticks.length % 2) return false
  const bolds = [...text.matchAll(/\*\*/g)]
  if (bolds.length % 2) return false
  const noBoldOrBullet = stripUnorderedStarBullet(text).replace(/\*\*/g, '  ')
  const stars = [...noBoldOrBullet.matchAll(/\*/g)]
  if (stars.length % 2) return false
  const openBracket = text.lastIndexOf('[')
  if (openBracket >= 0) {
    const after = text.slice(openBracket)
    const closedLink = /^\[[^\]]*\]\([^)]*\)/.test(after)
    const closedCite = /^\[S\d+\]/.test(after)
    const closedBracket = /^\[[^\]]*\]/.test(after) && !/^\[[^\]]*\]\($/.test(after) && !/^\[[^\]]*\]\([^)]*$/.test(after)
    if (!closedLink && !closedCite && (!closedBracket || /^\[S\d*$/.test(after))) return false
  }
  return true
}

function lastBalancedSentenceEnd(text) {
  const boundaries = [...text.matchAll(/[。！？]\s*|\n\s*\n/g)]
  for (let i = boundaries.length - 1; i >= 0; i -= 1) {
    const candidate = boundaries[i].index + boundaries[i][0].length
    const paraBreak = text.lastIndexOf('\n\n', Math.max(0, candidate - 1))
    const paraStart = paraBreak < 0 ? 0 : paraBreak + 2
    if (hasBalancedInlineMarkdown(text.slice(paraStart, candidate))) {
      return candidate
    }
  }
  return 0
}

function findTableStart(tailPara) {
  const lines = tailPara.split('\n')
  let offset = 0
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (i + 1 < lines.length) {
      const next = lines[i + 1]
      if (isGfmTableStart(line, next)) {
        return { index: offset, cols: splitGfmCells(line).length, confirmed: true }
      }
      if (line.includes('|') && !NON_TABLE_PREFIX_RE.test(line)) {
        // Penultimate line has `|` and trailing line looks like an incomplete divider (e.g. `---|` or empty after `\n`) -> hold!
        if (i + 1 === lines.length - 1 && (!next.trim() || POTENTIAL_DIVIDER_PREFIX_RE.test(next))) {
          return { index: offset, cols: 0, confirmed: false }
        }
      }
    } else if (line.includes('|') && !NON_TABLE_PREFIX_RE.test(line)) {
      // Live trailing line contains `|` — could be a piped or unpiped table header; hold until next line disambiguates.
      return { index: offset, cols: 0, confirmed: false }
    }
    offset += line.length + 1
  }
  return null
}

function isDefinitelyNonTablePartial(partial) {
  if (!partial || !partial.trim()) return false
  if (NON_TABLE_PREFIX_RE.test(partial)) return true
  if (!partial.includes('|') && (/[，,。！？；;：:]/.test(partial) || partial.trim().length > 16)) return true
  return false
}

function safeInlineCutoff(segment, { completedLine = false, hasTables = false } = {}) {
  let cut = segment.length
  if (!cut) return 0

  // Never flush inside incomplete inline Markdown spans or protocol/placeholder markers.
  for (const marker of ['<', '｜', '{{', '```']) {
    const idx = segment.indexOf(marker)
    if (idx >= 0 && idx < cut) cut = idx
  }
  if (!/^\s*\|/.test(segment)) {
    const pipeIdx = segment.indexOf('|')
    if (pipeIdx >= 0 && pipeIdx < cut) {
      const afterPipe = segment.slice(pipeIdx)
      if (/^\|(?:[｜|]?D(?:S(?:M(?:L)?)?)?)?$/i.test(afterPipe) || /^\|[｜|]?DSML/i.test(afterPipe)) {
        cut = pipeIdx
      }
    }
  }
  const maskedForUrl = maskSafePublicLinks(segment.slice(0, cut))
  const urlMatch = maskedForUrl.match(/https?:\/\/\S*$|file:\/\/\S*$|\/(?:Users|home|tmp|var|private|workspace|api)\/\S*$/i)
  if (urlMatch && urlMatch.index < cut) cut = urlMatch.index

  // Hold back unclosed inline emphasis / code / link / citation brackets.
  // Mask leading unordered-list `* ` bullets so bullet lists are never miscounted as italic emphasis.
  const slice = segment.slice(0, cut)
  const backticks = [...slice.matchAll(/`/g)]
  if (backticks.length % 2) cut = Math.min(cut, backticks.at(-1).index)
  const bolds = [...segment.slice(0, cut).matchAll(/\*\*/g)]
  if (bolds.length % 2) cut = Math.min(cut, bolds.at(-1).index)
  const singleStar = stripUnorderedStarBullet(segment.slice(0, cut)).replace(/\*\*/g, '  ')
  const stars = [...singleStar.matchAll(/\*/g)]
  if (stars.length % 2) cut = Math.min(cut, stars.at(-1).index)
  const openBracket = segment.slice(0, cut).lastIndexOf('[')
  if (openBracket >= 0) {
    const afterBracket = segment.slice(openBracket, cut)
    const closedLink = /^\[[^\]]*\]\([^)]*\)/.test(afterBracket)
    const closedCite = /^\[S\d+\]/.test(afterBracket)
    // Hold ambiguous trailing `[label]` (non-citation) for 1 token so `[label](url)` never flashes raw `[label]`.
    const ambiguousTrailingBracket = !completedLine && /^\[[^\]]*\]$/.test(afterBracket)
    const closedBracket = /^\[[^\]]*\]/.test(afterBracket) && !/^\[[^\]]*\]\($/.test(afterBracket) && !/^\[[^\]]*\]\([^)]*$/.test(afterBracket) && !ambiguousTrailingBracket
    if (!closedLink && !closedCite && (!closedBracket || /^\[S\d*$/.test(afterBracket))) {
      cut = Math.min(cut, openBracket)
    }
  }

  // Backtrack before clause-level cleaning stems, contrast clauses that may be stripped by cleanAnswerText,
  // or downward table pointers that could be rewritten when more tokens arrive.
  if (!completedLine) {
    const windowStart = Math.max(0, cut - 22)
    const windowText = segment.slice(windowStart, cut)
    CLAUSE_RISK_RE.lastIndex = 0
    const riskMatch = CLAUSE_RISK_RE.exec(windowText)
    if (riskMatch) {
      cut = Math.min(cut, windowStart + riskMatch.index)
    }
    // Hold an unfinished contrast clause (e.g. "，但记录未单独列出...") until its clause ends or exceeds 28 chars,
    // so cleanAnswerText stripping the clause never strands a dangling "，但" or "，但记" in already-flushed text.
    const livePrefix = segment.slice(0, cut)
    const lastClauseSep = Math.max(
      livePrefix.lastIndexOf('，'),
      livePrefix.lastIndexOf(','),
      livePrefix.lastIndexOf('；'),
      livePrefix.lastIndexOf(';'),
    )
    if (lastClauseSep >= 0) {
      const clauseTail = livePrefix.slice(lastClauseSep + 1).trimStart()
      if (/^(?:但是?|不过|然而|只是|而|且|另外|此外)/.test(clauseTail) && clauseTail.length <= 28) {
        cut = Math.min(cut, lastClauseSep)
      }
    }
    if (hasTables) {
      const dirStart = Math.max(0, cut - 10)
      const dirMatch = segment.slice(dirStart, cut).match(/(?:见下|如下|见下方|下方|下表)[^\n。！？；;，,]{0,8}$/)
      if (dirMatch) {
        cut = Math.min(cut, dirStart + dirMatch.index)
      }
    }
  }

  // On a live streaming line, avoid splitting mid-identifier, trailing dangling syntax, or hanging conjunctions
  // before a clause that might be stripped by cleanAnswerText (e.g. "南国顺居全院第 1，但" + stripped clause).
  // Balanced closing Markdown delimiters (**...**, *...*, `...`) are already verified above, so preserve them.
  let safe = segment.slice(0, cut)
  if (!completedLine) {
    safe = safe.replace(/[A-Za-z0-9_./:@#\\~-]+$/u, '')
    safe = safe.replace(/(?:[，,；;：:]\s*)?(?:但是?|不过|然而|只是|而且|并且|且|而|并|同时|另外|此外)\s*$/u, '')
    safe = safe.replace(/[，,；;：:、\s（(《“"‘'—\-#\[<｜{]+$/u, '')
    // Only trim trailing * or ` if NOT closing a balanced emphasis/code span.
    while (/(?:\*\*|\*|`)$/.test(safe)) {
      if (safe.endsWith('**') && ([...safe.matchAll(/\*\*/g)].length % 2 === 0) && !/\*\*\s*$/.test(safe.slice(0, -2))) break
      if (safe.endsWith('`') && ([...safe.matchAll(/`/g)].length % 2 === 0) && safe.slice(0, -1).includes('`')) break
      if (safe.endsWith('*') && !safe.endsWith('**') && ([...stripUnorderedStarBullet(safe).replace(/\*\*/g, '  ').matchAll(/\*/g)].length % 2 === 0)) break
      safe = safe.slice(0, -1)
    }
  } else {
    safe = safe.trimEnd()
  }

  // For bullet items with a label (e.g. "- 毕业：..." or bare "- **导师名**"), wait until clean body text follows.
  if (BULLET_LINE_RE.test(segment)) {
    const colonMatch = segment.match(BULLET_COLON_RE)
    if (colonMatch) {
      if (safe.length < colonMatch[0].length + 2) return 0
    } else if (!completedLine && BARE_BOLD_BULLET_RE.test(safe)) {
      return 0
    } else if (safe.replace(BULLET_LINE_RE, '').length < 3) {
      return 0
    }
  }
  // For Markdown headings, wait until heading text is clearly underway.
  if (/^\s*#{1,6}(?:\s|$)/.test(segment)) {
    const headingBody = safe.replace(/^\s*#{1,6}\s*/, '').replace(/\*\*/g, '')
    if (headingBody.length < 2) return 0
  }
  return safe.length
}

function computeSafeEnd(raw, tables) {
  let limit = raw.length
  const fences = [...raw.matchAll(/^[ \t]*```/gm)]
  if (fences.length % 2) limit = fences.at(-1).index

  const work = raw.slice(0, limit)
  const paraBreak = work.lastIndexOf('\n\n')
  const paraStart = paraBreak < 0 ? 0 : paraBreak + 2
  const tailPara = work.slice(paraStart)
  const tableHit = findTableStart(tailPara)

  if (tableHit) {
    const tableStart = paraStart + tableHit.index
    if (!tableHit.confirmed || tables.length > 0) {
      // Unconfirmed potential unpiped header/divider OR artifact tables exist: hold cleanly from tableStart.
      limit = tableStart
    } else {
      // Standalone Markdown table (piped, unpiped, mixed, or single-column GFM):
      // advance ONLY across complete table rows, then let normal sentence/protocol guards govern non-table lines.
      const tableText = work.slice(tableStart)
      const completeLines = tableText.match(/[^\n]*\n/g) || []
      const hasValidHeader = completeLines.length >= 3 && isGfmTableStart(completeLines[0].trimEnd(), completeLines[1].trimEnd())
      if (hasValidHeader) {
        const expectedCols = splitGfmCells(completeLines[0]).length
        let safeRowLen = completeLines[0].length + completeLines[1].length
        let k = 2
        while (k < completeLines.length && isGfmTableRow(completeLines[k].trimEnd(), expectedCols)) {
          safeRowLen += completeLines[k].length
          k += 1
        }
        const trailingAfterTable = tableText.slice(safeRowLen)
        if (k === completeLines.length && (!trailingAfterTable.trim() || !isDefinitelyNonTablePartial(trailingAfterTable))) {
          return tableStart + safeRowLen
        }
        // Non-table text follows the table in the same paragraph: keep table committed and fall through for tail guards.
        const tableEnd = tableStart + safeRowLen
        const tailSlice = work.slice(tableEnd, limit)
        let end = tableEnd + lastBalancedSentenceEnd(tailSlice)
        const remainder = work.slice(end, limit)
        if (remainder) {
          const tailSafe = advanceSafeRemainder(remainder, work, end, tables.length > 0)
          end = Math.max(end, tailSafe)
        }
        return end
      }
      limit = tableStart
    }
  }

  const text = work.slice(0, limit)
  let end = lastBalancedSentenceEnd(text)

  const remainder = text.slice(end)
  if (!remainder) return end
  return advanceSafeRemainder(remainder, text, end, tables.length > 0)
}

const UNPIPED_HEADER_LEAD_RE = /^[\u4e00-\u9fa5A-Za-z0-9_()（）/\-]{1,10}\s*$/u

function advanceSafeRemainder(remainder, fullText, startOffset, hasTables = false) {
  let end = startOffset
  const lines = remainder.split('\n')
  let offset = startOffset
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const isLast = i === lines.length - 1
    const atParagraphStart = offset === 0 || fullText.slice(0, offset).endsWith('\n\n')
    if (atParagraphStart && line.length < 20 && EXCLUDED_HEADING_PREFIX_RE.test(line)) {
      break
    }
    if (UNSAFE_PROTOCOL_RE.test(maskSafePublicLinks(line))) {
      // Allow safe prefix before an incomplete link/protocol marker to flush without blocking completed public links.
      const safeLen = safeInlineCutoff(line, { completedLine: !isLast, hasTables })
      if (safeLen > 0) end = Math.max(end, offset + safeLen)
      break
    }
    if (!isLast) {
      const trimmedLine = line.trimEnd()
      if (!trimmedLine) {
        offset += line.length + 1
        end = offset
        continue
      }
      const safeLen = safeInlineCutoff(line, { completedLine: true, hasTables })
      if (safeLen === trimmedLine.length && safeLen > 0) {
        offset += line.length + 1
        end = offset
        continue
      }
      if (safeLen > 0) end = Math.max(end, offset + safeLen)
      break
    }
    if (SENTENCE_HOLD_RE.test(line)) {
      break
    }
    // Hold recognized unpiped table header stems at paragraph start (and short punctuation-free leads when
    // structured artifacts already exist) so unpiped table headers ("导师 | 学院") never flash or duplicate.
    const trimmedLead = line.trimStart()
    if (atParagraphStart && (STANDALONE_TABLE_HEADER_STEM_RE.test(trimmedLead) || (hasTables && UNPIPED_HEADER_LEAD_RE.test(trimmedLead)))) {
      break
    }
    // Hold 1-char leads and short prefixes of defensive starter stems (e.g. 如/上/建/请 -> 如果/上述/建议联系/请核实).
    const strippedLead = line.replace(/^\s*(?:#{1,6}\s*|[-*+]\s+)?/, '').replace(/\s+/g, '')
    if (strippedLead.length < 2 || (strippedLead.length < 4 && HOLD_LEAD_CHAR_RE.test(strippedLead))) {
      break
    }
    const safeLen = safeInlineCutoff(line, { hasTables })
    if (safeLen > 0) {
      end = Math.max(end, offset + safeLen)
    }
  }
  return end
}

export function createAnswerStream(publish,initial='',tables=[],question,options={}) {
  const preserveFilenames=options?.preserveFilenames
  let raw='',visible=initial,publishedRawEnd=0
  let committedRawEnd=0,committedPublic=initial,committedFenceParity=0
  let inCommittedTable=false,committedTableCols=0,committedTableHeader=''
  const prefix=initial?initial+'\n\n':''
  const stripMailIntro=body=>/^收件人：/.test(initial)&&/邮件|写信/.test(question||'')
    ?body.replace(/^\s*(?:以下|下面)[^\n。！？]*(?:邮件|草稿)[^\n。！？]*[。！？：:]?(?:\n+|$)/u,'').replace(/^\s*(?:\*\*)?收件人(?:\*\*)?\s*[：:][^\n]*(?:\n|$)/u,'')
    :body

  function combineWithCommitted(activeBody, rawGap) {
    const cleanTail = publicText(activeBody, { tables, question, preserveFilenames }).trim()
    if (!committedPublic) return (prefix + cleanTail).trim()
    if (!cleanTail) return committedPublic
    const hadBlankLine = /^\s*\n/.test(rawGap) || (committedRawEnd >= 2 && raw.slice(committedRawEnd - 2, committedRawEnd) === '\n\n')
    const joiner = hadBlankLine ? '\n\n' : '\n'
    return (committedPublic + joiner + cleanTail).trim()
  }

  function projectCommittedTableRow(line) {
    if (!committedTableHeader) return publicText(line, { tables, question, preserveFilenames }).trim()
    const projected = publicText(`${committedTableHeader}\n${line}`, { tables, question, preserveFilenames }).trim()
    const projectedLines = projected.split('\n')
    return projectedLines.length >= 3 ? projectedLines.slice(2).join('\n').trim() : ''
  }

  function flushCommittedTableRows() {
    // O(1) per-row streaming cursor for long uninterrupted standalone Markdown tables.
    while (inCommittedTable && committedRawEnd < raw.length) {
      const nlIdx = raw.indexOf('\n', committedRawEnd)
      if (nlIdx < 0) {
        const partial = raw.slice(committedRawEnd)
        if (isDefinitelyNonTablePartial(partial)) {
          inCommittedTable = false
          committedTableHeader = ''
          committedTableCols = 0
          return true
        }
        return false
      }
      const line = raw.slice(committedRawEnd, nlIdx)
      if (!isGfmTableRow(line, committedTableCols)) {
        inCommittedTable = false
        committedTableHeader = ''
        committedTableCols = 0
        return true
      }
      const nextRawEnd = nlIdx + 1
      const cleanRow = projectCommittedTableRow(line)
      committedRawEnd = nextRawEnd
      publishedRawEnd = Math.max(publishedRawEnd, nextRawEnd)
      if (cleanRow) {
        const nextContent = committedPublic ? `${committedPublic}\n${cleanRow}` : (prefix + cleanRow).trim()
        if (nextContent.length > visible.length && nextContent.startsWith(visible)) {
          const text = nextContent.slice(visible.length)
          visible = nextContent
          committedPublic = nextContent
          publish(text, nextContent)
        } else {
          committedPublic = nextContent
        }
      }
    }
    return false
  }

  function flush(complete=false) {
    if (inCommittedTable) {
      const exitedTable = flushCommittedTableRows()
      if (!complete && !exitedTable) return
      if (complete && inCommittedTable) {
        const trailingLine = raw.slice(committedRawEnd).trim()
        const cleanRow = trailingLine && isGfmTableRow(trailingLine, committedTableCols)
          ? projectCommittedTableRow(trailingLine)
          : null
        inCommittedTable = false
        committedTableHeader = ''
        committedTableCols = 0
        if (cleanRow !== null) {
          committedRawEnd = raw.length
          publishedRawEnd = raw.length
          if (cleanRow) {
            const nextContent = committedPublic ? `${committedPublic}\n${cleanRow}` : (prefix + cleanRow).trim()
            if (nextContent.length > visible.length && nextContent.startsWith(visible)) {
              const text = nextContent.slice(visible.length)
              visible = nextContent
              committedPublic = nextContent
              publish(text, nextContent)
            }
          }
          return
        }
      }
    }
    // Process only the active unfinished suffix from committedRawEnd for O(N) streaming instead of O(N^2) rescans.
    const activeRaw = raw.slice(committedRawEnd)
    const relEnd = complete ? activeRaw.length : computeSafeEnd(activeRaw, tables)
    const end = committedRawEnd + relEnd
    if (!complete && end <= publishedRawEnd) return

    const sliceToProject = committedRawEnd === 0 ? stripMailIntro(activeRaw.slice(0, relEnd)) : activeRaw.slice(0, relEnd)
    let content = committedRawEnd === 0
      ? (prefix + publicText(sliceToProject, { tables, question, preserveFilenames })).trim()
      : combineWithCommitted(sliceToProject, raw.slice(committedRawEnd, end))

    if (!content.startsWith(visible)) {
      if (!complete) return
      // Project full raw text (never a mid-table slice) and append only unseen clean paragraphs.
      const fullClean = (prefix + publicText(stripMailIntro(raw), { tables, question, preserveFilenames })).trim()
      if (fullClean.startsWith(visible)) {
        content = fullClean
      } else {
        const fullBlocks = fullClean.split(/\n{2,}/).map(s => s.trim()).filter(Boolean)
        const visBlocks = new Set(visible.split(/\n{2,}/).map(s => s.trim()).filter(Boolean))
        const unseen = fullBlocks.filter(b => !visBlocks.has(b) && !visible.includes(b))
        content = unseen.length ? `${visible}\n\n${unseen.join('\n\n')}`.trim() : visible
      }
      if (!content.startsWith(visible)) content = visible
    }

    if (content.length > visible.length) {
      const text = content.slice(visible.length)
      visible = content
      publishedRawEnd = end
      // Freeze completed double-newline paragraph boundaries OR enter O(1) table-row cursor for standalone tables.
      if (!complete) {
        const publishedSlice = raw.slice(committedRawEnd, publishedRawEnd)
        const breakIdx = publishedSlice.lastIndexOf('\n\n')
        if (breakIdx >= 0) {
          const advance = breakIdx + 2
          const chunkBeforeBreak = publishedSlice.slice(0, advance)
          const fenceCount = (chunkBeforeBreak.match(/^[ \t]*```/gm) || []).length
          if ((committedFenceParity + fenceCount) % 2 === 0) {
            const frozenBody = committedRawEnd === 0 ? stripMailIntro(chunkBeforeBreak) : chunkBeforeBreak
            const frozenContent = committedRawEnd === 0
              ? (prefix + publicText(frozenBody, { tables, question, preserveFilenames })).trim()
              : combineWithCommitted(frozenBody, chunkBeforeBreak)
            if (visible.startsWith(frozenContent)) {
              committedRawEnd += advance
              committedPublic = frozenContent
              committedFenceParity = 0
            }
          }
        }
        // If we just committed complete rows of a standalone Markdown table ending at '\n', switch to O(1) row cursor.
        if (tables.length === 0 && publishedRawEnd > committedRawEnd && raw[publishedRawEnd - 1] === '\n') {
          const tailPublished = raw.slice(committedRawEnd, publishedRawEnd)
          const hit = findTableStart(tailPublished)
          if (hit?.confirmed) {
            const preFences = (tailPublished.slice(0, hit.index).match(/^[ \t]*```/gm) || []).length
            const tLines = tailPublished.slice(hit.index).match(/[^\n]*\n/g) || []
            if (
              (committedFenceParity + preFences) % 2 === 0 &&
              tLines.length >= 3 &&
              isGfmTableStart(tLines[0].trimEnd(), tLines[1].trimEnd()) &&
              tLines.slice(2).every(l => isGfmTableRow(l.trimEnd(), hit.cols))
            ) {
              committedRawEnd = publishedRawEnd
              committedPublic = visible
              inCommittedTable = true
              committedTableCols = hit.cols
              committedTableHeader = `${tLines[0].trimEnd()}\n${tLines[1].trimEnd()}`
            }
          }
        }
      }
      publish(text, content)
    } else if (complete) {
      publishedRawEnd = end
    }
  }
  return {write(text){raw+=text;flush()},finish(){flush(true)}}
}
