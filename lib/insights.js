// 北极星的「评价洞察」：把整理后的学生评价归纳为可读标签与画像维度。
// 原则：忠实归纳评价要点，每个标签都附带触发它的依据语句，负面信息与正面信息同等呈现。

export const FLAGSHIP_ACADEMIC_RE=/首席科学家|国家杰出青年|杰青|优秀青年科学基金|国家优青|优青|长江学者|万人计划|青年人才托举|小米青年学者|百千万人才|新世纪优秀人才/
export const TOP_PUBLICATION_RE=/CCF[\s-]*A|CVPR|ICCV|ECCV|NeurIPS|NIPS|ICML|ICLR|ACL|EMNLP|SIGKDD|KDD|AAAI|IJCAI|WWW|SIGIR|INFOCOM|MOBICOM|SIGCOMM|NDSS|CCS|USENIX|S&P|Oakland|OSDI|SOSP|PLDI|POPL|ICSE|FSE|ASE|ISSTA|ISSAC|PKC|ISIT|CRYPTO|EUROCRYPT|ASIACRYPT|SIAM|IEEE\s*(?:JSAC|TIFS|TPAMI|PAMI|TKDE|TMC|TDSC|ToN|TSC|TC|TPDS)|ACM\s*(?:TOIS|TOCS|CCS)|中科院\s*[1一]\s*区|JCR\s*[1一]\s*区|最佳论文|Best\s*Paper|ESI\s*高被引/i
export const NATIONAL_PROJECT_RE=/(?:主持|牵头|负责人|承担)[^。；\n]{0,28}(?:国家重点研发|国家自然科学基金|国家重大专项|国家级(?:科研)?项目|重点研发计划)/

const SURNAME_GROUPS=[['傅','付'],['卢','芦'],['肖','萧'],['严','阎','闫'],['戴','代'],['张','章'],['邱','丘'],['吕','呂'],['钟','锺'],['吴','武'],['袁','元']]
const SURNAME_MAP=new Map(SURNAME_GROUPS.flatMap(group=>group.map(char=>[char,group.filter(other=>other!==char)])))
export function surnameVariants(char){
  const text=String(char||'').trim()
  if(text.length!==1)return []
  return SURNAME_MAP.get(text)||[]
}
export function nameVariants(name){
  const text=String(name||'').trim()
  if(text.length<2)return []
  const alts=SURNAME_MAP.get(text[0])
  return alts?alts.map(char=>char+text.slice(1)):[]
}
export function homophoneMatches(value,rows){
  const variants=nameVariants(value)
  if(!variants.length)return []
  return rows.filter(row=>variants.includes(row.name||row.mentor_name))
}

const RULES=[
  // ---- 值得注意的正面信号 ----
  {id:'internship_ok',tone:'good',label:'可以实习',test:s=>{const explicitWindow=/研[一二三][上下]?(?:学期|暑假|寒假|结束)?.{0,8}(?:可|能|允许)(?:以)?(?:外出|出去|自主|自行)?实习|完成.{0,12}后.{0,6}(?:可|能|允许)(?:以)?(?:外出|出去)?(?:实习)?|既包含允许实习/.test(s);return (explicitWindow||/(?:可|允许|能|放|支持|鼓励)(?:以)?(?:学生)?(?:外出|出去|自主|自行)?(?:短期)?实习|实习(?:自由|宽松|支持|放行)|主动放实习/.test(s))&&(explicitWindow||!/不(?:允许|让|能|可|支持)(?:学生)?(?:自主|外出|出去|自行){0,2}实习|禁止(?:外出)?实习/.test(s))}},
  {id:'no_clock',tone:'good',label:'不打卡',test:s=>/(?:不|无|免)(?:固定|用|需要?|要求|强制|设|必)?[^。；，\n]{0,12}(?:打卡|坐班)|无(?:需|须)(?:打卡|坐班)|不强制(?:每日|每天)?到(?:实验室|岗|场)|弹性(?:工作|考勤|到岗)/.test(s)&&!/每天.{0,6}打卡|打卡严格/.test(s)},
  {id:'free_time',tone:'good',label:'时间自由',test:s=>/时间(?:比较|较为?|很|相对|十分|相当)?(?:自由|充裕|灵活)|管理(?:比较|较为?|很|相对|十分|算)?(?:宽松|不严|松)|(?:自主|自由)(?:安排|支配)|放养|不(?:怎么)?管|约束(?:较|很)?少/.test(s)&&!/不自由|过于放养/.test(s)},
  {id:'no_paper',tone:'good',label:'不卡论文',test:s=>/(?:不|无)(?:额外|强制|硬性)?要求(?:发表?)?(?:小)?(?:论文|SCI|ccf|CCF)|无(?:SCI|小论文)[^。；，\n]{0,8}(?:硬性|额外)?(?:指标|要求)|没有(?:额外|硬性|明确的?)?(?:发|发表)?(?:小)?论文(?:要求|条件|指标)|论文要求(?:放宽|不高|宽松|较低)|以专利代替论文|专利代替/.test(s)},
  {id:'personal',tone:'good',label:'亲自指导',test:s=>/(?<!不|少)亲自(?:指导|带|改)|本人(?:直接|亲自)(?:指导|带)|(?:耐心|悉心|认真|细致|手把手)(?:地)?(?:指导|解答|修改)|指导(?:认真|耐心|细致|到位)|手把手/.test(s)},
  {id:'kind',tone:'good',label:'尊重学生',test:s=>/尊重学生|和蔼|和气|情绪稳定|(?:待人|导师|老师|为人|性格)?(?:很|非常|比较|十分|颇为)?(?:友善|和善|亲切|随和|平易近人|好沟通|容易沟通)|(?:导师|老师|性格|脾气)(?:很|比较)?(?:温和|好)|师生关系(?:很|比较|十分|相当)?(?:融洽|和谐|好|不错)|体谅|为学生(?:着想|考虑)|替学生(?:着想|考虑)|从学生(?:角度|立场)|人(?:很|非常)?好|(?:没有|不摆|毫无)架子|nice/i.test(s)&&!/尊重不足|(?:不|不太|不怎么|不够|缺乏)尊重|关系(?:一般|较差|很差|紧张)|关系不和|不融洽|偏向自己的项目/.test(s)},
  {id:'resources',tone:'good',label:'资源充足',test:s=>/经费(?:很|较|比较|十分)?(?:充足|充裕|多|足|宽裕)|项目资源(?:丰富|充足)|资源(?:丰富|充足|较足|充沛)/.test(s)||/项目(?:很|较|比较|数量)?(?:多|丰富)/.test(s)&&/锻炼|实践|经验|资源|经费|机会/.test(s)&&!/杂|申请书|很少见/.test(s)},
  {id:'career',tone:'good',label:'去向不错',test:s=>/(?:去向|就业|进入|入职|去了|毕业生?|往届|offer).{0,16}(?:百度|腾讯|阿里|字节|华为|微软|Google|Microsoft|BAT|美团|京东|大厂|互联网)|(?:百度|腾讯|阿里|字节|华为|微软|Google|Microsoft|BAT|美团|京东|大厂).{0,10}(?:offer|SP|入职|就业)|SP待遇|(?:毕业)?去向(?:很|较|比较|整体)?(?:好|不错|理想)|就业(?:前景|情况|整体)?(?:很|较|比较)?(?:好|不错|理想)/.test(s)&&!/去向.{0,4}一般|靠(?:学生)?(?:个人|自己)/.test(s)},
  {id:'holiday',tone:'good',label:'正常放假',test:s=>/(?:寒暑假|假期).{0,8}(?:正常|按校历|完整|充足)|按校历(?:正常)?放假/.test(s)},
  // ---- 需要看清的风险信号（如实保留，绝不弱化） ----
  {id:'no_internship',tone:'bad',label:'限制实习',test:s=>/不(?:允许|让|能|支持)(?:学生)?(?:自主|外出|出去|自行){0,2}实习|禁止(?:外出)?实习|阻止.{0,6}(?:外出|实习)|实习.{0,6}(?:影响|难以).{0,4}毕业/.test(s)},
  {id:'clock',tone:'bad',label:'打卡坐班',test:s=>/打卡|坐班|指纹|到岗时长|签到/.test(s)&&!/(?:不|无|免)(?:固定|用|需要?|要求|强制|设|必)?[^。；，\n]{0,12}(?:打卡|坐班)|无(?:需|须)(?:打卡|坐班)|没有打卡|不强制/.test(s)},
  {id:'nominal',tone:'bad',label:'非本人带教',test:s=>/挂名|已不直接带学生|不直接带学生|不亲自(?:指导|带|承担)|(?:学生|硕士)?交(?:由|给).{1,10}(?:指导|培养|带|负责)|主要由(?:博士生?|博士后|博后|师兄|师姐|其他(?:老师|教师)|年轻教师)(?:日常|具体|实际)?(?:指导|培养|带|管理|负责)|由(?:博士生?|博士后|师兄|师姐)(?:日常|具体|实际)?(?:指导|带)|平时.{0,4}很少(?:见到|到实验室|指导)|很少(?:见到导师|去实验室)/.test(s)},
  {id:'exploit',tone:'bad',label:'压榨记录',test:s=>/压榨|PUA|(?:低成本|廉价)劳动力|过度加班|半夜开会|被迫退学|打压/.test(s)&&!/(?:不|不会|从不|从无|没有|并无)压榨|不PUA/.test(s)},
  {id:'abuse',tone:'bad',label:'会骂人',test:s=>/辱骂|骂人|会骂|骂学生|咆哮|责骂|训斥/.test(s)&&!/(?:不|不会|从不|不直接)(?:辱骂|骂|责骂|训斥)/.test(s)},
  {id:'not_recommended',tone:'bad',label:'整体不推荐',test:s=>/不推荐|评价(?:很|较|比较|极|偏|明显)?(?:差|负面)|体验(?:很|较|比较|极|偏)?差|慎选|避雷|劝退|谨慎避开/.test(s)},
  {id:'overtime',tone:'bad',label:'加班较多',test:s=>{const t=s.replace(/(?:晋升|考核|非升即走|科研|论文|学术|发论文|毕业|竞争(?:和|与)科研)(?:方面的?|上的?)?压力(?:很|较|比较|不)?(?:大|小)/g,'').replace(/不(?:强制|要求)[^。；，\n]{0,6}(?:周末)?加班/g,'');return /经常加班|加班(?:较|很|比较)?多|加班(?:是|成|为)?常态|(?<!自愿)周末(?:要|需|必须|默认)(?:加班|到岗|到实验室|在场)|(?<!不强制|不要求|自愿)周末加班(?!自愿|全凭自愿)|假期(?:很|较)?短|没有假期|(?:任务|杂务|杂事)(?:繁重|繁多|很重|较重)|工作负担重|(?<!不)(?:很|较|非常|比较|整体较)累|工作(?:辛苦|较累)|工作(?:至|到)2[2-4]点?|熬夜|压力(?:很|较|比较)?大/.test(t)&&!/自愿(?:周末)?加班|加班(?:全凭)?自愿|压力(?:不大|较小|小|不算大)/.test(t)}},
  {id:'low_pay',tone:'bad',label:'补助偏低',test:s=>/补助.{0,10}(?:少|低|没有|停发|拖欠|晚发|不发)|不发(?:放)?补助|劳务.{0,14}(?:少|低|晚|拖欠)|没有(?:补助|劳务)|(?:整体|总体|待遇)(?:水平)?(?:较|偏|很)低/.test(s)},
  {id:'delay',tone:'bad',label:'毕业风险',test:s=>/延毕|延期(?:毕业|六个月|半年)?|没有按时毕业|毕业(?:困难|难)/.test(s)&&!/无延毕|不延毕|没有延毕|按时毕业的很多/.test(s)},
  {id:'mood',tone:'bad',label:'情绪化',test:s=>/情绪(?:化|影响|不稳定|起伏大)|发脾气|酒后/.test(s)&&!/情绪稳定|(?:不|很少|几乎不|从不)发脾气/.test(s)},
  // ---- 中性但关键的条件 ----
  {id:'paper_high',tone:'note',label:'论文要求高',test:s=>/要求.{0,14}(?:SCI|CCF|[AB]类|一区|二区|两篇|三篇|一作)|(?:论文|科研|实验)(?:能力)?(?:要求|压力)(?:较|很|比较|偏)?(?:高|大)/.test(s)&&!/(?:不|无)(?:额外|强制|硬性)?要求|放宽/.test(s)},
  {id:'academic',tone:'note',label:'偏学术',test:s=>/偏(?:向)?学术|学术(?:导向|为主|氛围|路线|型)|(?:重视|看重|注重)(?:论文|科研|学术)|科研(?:任务)?(?:较|很)?(?:多|重)/.test(s)},
  {id:'engineering',tone:'note',label:'偏工程',test:s=>/偏(?:向)?工程|侧重工程|工程(?:导向|型|为主|开发)|以(?:项目|开发|工程)为主|项目(?:开发)?为主/.test(s)},
  {id:'travel',tone:'note',label:'可能出差',test:s=>/出差|外派/.test(s)},
]

const strip=s=>s.replace(/^[-•\s]+/,'').replace(/^[\u4e00-\u9fa5A-Za-z/、与和]{1,10}[：:]\s*/u,'').trim()
export function sentencesOf(text){return String(text||'').split(/[。；;！!\n]/).map(strip).filter(s=>s.length>=3)}

function stipendAmount(mentor){
  if(Number.isFinite(mentor.stipend_monthly_max))return mentor.stipend_monthly_max
  if(Number.isFinite(mentor.stipend_monthly_min))return mentor.stipend_monthly_min
  // Free-text amounts can describe company payments or project bonuses; only curated monthly fields are numeric.
  return null
}

const CN_HUNDRED_MAP={一:100,二:200,两:200,三:300,四:400,五:500,六:600,七:700,八:800,九:900}
const CN_THOUSAND_MAP={一:1000,二:2000,两:2000,三:3000,四:4000,五:5000,六:6000,七:7000,八:8000,九:9000}

function stripNonStipendNumbers(text){
  return String(text)
    .replace(/(?:企业|公司)[^，,。；;\n]{0,12}(?:给|付给|支付(?:给)?)导师\s*\d+(?:\.\d+)?\s*元?/g,' ')
    .replace(/(?:给|付给|支付(?:给)?)导师\s*\d+(?:\.\d+)?\s*元?/g,' ')
    .replace(/(?:加上)?(?:学校|国家)(?:统一)?(?:发|发放)的?\s*\d+(?:\.\d+)?\s*元?(?:补助|补贴|津贴)?/g,' ')
    .replace(/(?:每年|每学期|逐年|每次)(?:上涨|涨|增加|递增|加)\s*\d+(?:\.\d+)?\s*元?/g,' ')
    .replace(/(?:每天|每日|按天(?:结算)?[^，,。；;\n]{0,10}|\/天)[^，,。；;\n]{0,8}\d+(?:\.\d+)?(?:\s*[—\-~～到至]\s*\d+(?:\.\d+)?)?\s*元?(?:以上|左右)?/g,' ')
    .replace(/\d+(?:\.\d+)?(?:\s*[—\-~～到至]\s*\d+(?:\.\d+)?)?\s*元?\s*(?:\/天|每天|每日)/g,' ')
    .replace(/(?:19|20)\d{2}\s*[年级届起]/g,' ')
    .replace(/(?<![0-9.])(?:985|211)(?![0-9.]|\s*(?:元|块|\/月|每月))/g,' ')
    .replace(/\d+\s*[年届级号室栋楼层组人分%名个项次天周小时]/g,' ')
}

export function parseMonthlyStipendRange(stipendText){
  if(!stipendText||typeof stipendText!=='string')return null
  const raw=stipendText.trim()
  if(!raw)return null
  // Only backfill structured monthly min/max when monthly cadence is explicit and not mixed with daily/company-to-mentor figures.
  if(!/(?:每月|按月|每个月|月度|月均|月补助|月劳务|月津贴|\/月)/.test(raw))return null
  if(/按天|每天|每日|\/天|日结/.test(raw))return null
  if(/(?:企业|公司)[^，,。；;\n]{0,12}(?:给|付给|支付(?:给)?)导师|(?:给|付给|支付(?:给)?)导师\s*\d/.test(raw))return null
  const cleaned=stripNonStipendNumbers(raw)
  const nums=[]
  const pushValid=v=>{if(Number.isFinite(v)&&v>=100&&v<=10000)nums.push(v)}
  for(const m of cleaned.matchAll(/(\d{3,4})(?:\s*[—\-~～到至]\s*(\d{3,4}))?\s*(?:元|块|RMB|\/月|每月|左右)(?![0-9.年届级号室栋楼层组人分%])/gi)){
    pushValid(Number(m[1]))
    if(m[2])pushValid(Number(m[2]))
  }
  for(const m of cleaned.matchAll(/(?:每月|按月|每个月|月度|月补助|月劳务|之后|此后|补助|补贴|津贴|劳务|发放|为|约|大约|大致)[^，,。；;\n\d]{0,8}(\d{3,4})(?:\s*[—\-~～到至]\s*(\d{3,4}))?(?![0-9.]|\s*[年届级号室栋楼层组人分%元块])/gi)){
    pushValid(Number(m[1]))
    if(m[2])pushValid(Number(m[2]))
  }
  for(const m of cleaned.matchAll(/([一二两三四五六七八九])千(?:([一二三四五六七八九])百?)?\s*元/g)){
    const v=(CN_THOUSAND_MAP[m[1]]||0)+(m[2]?CN_HUNDRED_MAP[m[2]]||0:0)
    pushValid(v)
  }
  for(const m of cleaned.matchAll(/([一二两三四五六七八九])百(?:([一二三四五六七八九])十)?\s*元/g)){
    const v=(CN_HUNDRED_MAP[m[1]]||0)+(m[2]?Number('一二三四五六七八九'.indexOf(m[2])+1)*10:0)
    pushValid(v)
  }
  if(!nums.length)return null
  return {min:Math.min(...nums),max:Math.max(...nums)}
}

export function parseStudentStipendForRadar(stipendText){
  if(!stipendText)return null
  // Strip company-to-mentor payments, years (19xx/20xx), university codes (985/211), and non-currency numbers
  // so text like "2025年停发补助" or "985生源有补贴" can never be misread as a monthly stipend.
  const cleaned=stripNonStipendNumbers(stipendText)
  const nums=[]
  const pushValid=v=>{if(Number.isFinite(v)&&v>=100&&v<=4500)nums.push(v)}
  for(const m of cleaned.matchAll(/(\d{3,4})(?:\s*[—\-~～到至]\s*(\d{3,4}))?\s*(?:元|块|RMB|\/月|每月|左右)(?![年届级号室栋楼层组人分%])/gi)){
    pushValid(Number(m[1]))
    if(m[2])pushValid(Number(m[2]))
  }
  if(!nums.length){
    for(const m of cleaned.matchAll(/(?:补助|补贴|津贴|劳务|到手|合计|发放|约|每月|月均|每生)\s*(?:为|约|约有|大约|至少|不低于|可达|在|有)?\s*(\d{3,4})(?:\s*[—\-~～到至]\s*(\d{3,4}))?(?!\s*[年届级号室栋楼层组人分%])/g)){
      pushValid(Number(m[1]))
      if(m[2])pushValid(Number(m[2]))
    }
  }
  if(!nums.length){
    for(const m of cleaned.matchAll(/([一二两三四五六七八九])千(?:([一二三四五六七八九])百?)?\s*元/g)){
      const v=(CN_THOUSAND_MAP[m[1]]||0)+(m[2]?CN_HUNDRED_MAP[m[2]]||0:0)
      pushValid(v)
    }
    for(const m of cleaned.matchAll(/([一二两三四五六七八九])百(?:([一二三四五六七八九])十)?\s*元/g)){
      const v=(CN_HUNDRED_MAP[m[1]]||0)+(m[2]?Number('一二三四五六七八九'.indexOf(m[2])+1)*10:0)
      pushValid(v)
    }
  }
  if(!nums.length)return null
  return Math.max(...nums)
}

function inferManagementFreedom(mentor){
  const text=String(mentor.management||'').trim()
  if(!text)return null
  const evidence=sentencesOf(text).slice(0,3)
  if(!evidence.length)return null
  const relaxed=/无需到实验室|不用到实验室|到实验室.*没有(?:统一)?规定|考勤(?:也)?不严格|出勤.*宽松|执行得(?:比较|较|相对)?宽松|时间安排.*(?:宽松|自由|灵活)|不设组会|不召开组会|通常不召开组会|催促较少|周末正常休息|业余生活受影响不大|要求不多|一般不会追究|很少出现在实验室|按部就班/.test(text)
  const veryRelaxed=/无需到实验室|不用到实验室|到实验室.*没有(?:统一)?规定|考勤(?:也)?不严格|出勤.*宽松/.test(text)
  const strict=/管理严格|随叫随到|按旷工处理|休息时间照样开会|周末.*开会|半夜开会|每天到实验室|每日到岗|必须每天|严格考勤/.test(text)
  const hasSchedule=/\d{1,2}:\d{2}\s*[—\-~～到至]\s*\d{1,2}:\d{2}|每周需?\s*\d+\s*小时|周一至周五|周报|早\d|晚\d/.test(text)
  if(strict&&!relaxed)return {value:hasSchedule?2:1.5,evidence}
  if(veryRelaxed&&!hasSchedule)return {value:4.5,evidence}
  if(relaxed&&hasSchedule)return {value:3.5,evidence}
  if(relaxed)return {value:4,evidence}
  if(hasSchedule)return {value:2.5,evidence}
  return null
}

const clamp=n=>Math.max(1,Math.min(5,Math.round(n*2)/2))

const NOMINAL_VERB_RE=/挂名|已不直接|不直接|不亲自/
const escapedNameCache=new Map()
const escapeName=name=>{let v=escapedNameCache.get(name);if(!v){v=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');escapedNameCache.set(name,v)}return v}
const nominalOthersReCache=new WeakMap()
function getNominalRegexForNames(names){
  if(!Array.isArray(names)||!names.length)return null
  let cached=nominalOthersReCache.get(names)
  if(cached!==undefined)return cached
  const uniq=[...new Set(names.filter(n=>typeof n==='string'&&n.length>=2))]
  cached=uniq.length?new RegExp(`(${uniq.map(escapeName).join('|')})[^，。；]{0,6}(?:挂名|已不直接|不直接|不亲自)`,'g'):null
  nominalOthersReCache.set(names,cached)
  return cached
}

/**
 * @param mentor 一条导师记录（mentors 数据集）
 * @param names  全部导师姓名，用于识别"实际带教人"
 */
export function mentorInsight(mentor,names=[]){
  const own=['mentor_note','review_text','management','internship','graduation','stipend_text'].flatMap(key=>sentencesOf(mentor[key]).map(text=>({text,scope:'个人'})))
  const others=names.filter(name=>name!==mentor.name)
  const team=sentencesOf(mentor.group_context).filter(text=>!others.some(name=>text.includes(name))||text.includes(mentor.name)).map(text=>({text,scope:'团队'}))
  const seen=new Set(),pool=[...own,...team].filter(item=>!seen.has(item.text)&&seen.add(item.text))
  const flags=[]
  const nominalRe=getNominalRegexForNames(names)
  const isOtherSubjectNominal=text=>{
    if(text.includes(mentor.name))return false
    if(others.some(other=>text.startsWith(other)))return true
    if(!NOMINAL_VERB_RE.test(text)||!nominalRe)return false
    nominalRe.lastIndex=0
    let m
    while((m=nominalRe.exec(text))!==null){
      if(m[1]!==mentor.name)return true
    }
    return false
  }
  for(const rule of RULES){
    const hits=pool.filter(item=>(rule.id!=='nominal'||!isOtherSubjectNominal(item.text))&&rule.test(item.text))
    if(!hits.length)continue
    const personal=hits.filter(hit=>hit.scope==='个人')
    // A personal record overrides the opposite team default.
    const chosen=personal.length?personal:hits
    const label=rule.id==='resources'&&chosen.some(hit=>/经费(?:充足|充裕|多|足)/.test(hit.text))?'经费充足':rule.label
    flags.push({id:rule.id,tone:rule.tone,label,scope:personal.length?'个人':'团队',evidence:[...new Set(chosen.map(hit=>hit.text))].slice(0,3)})
  }
  const has=id=>flags.some(flag=>flag.id===id),flag=id=>flags.find(flag=>flag.id===id)
  const personalHas=id=>flag(id)?.scope==='个人'
  // Personal evidence resolves conflicts with team defaults, and mutually exclusive tags never coexist.
  if(has('internship_ok')&&has('no_internship')){
    if(personalHas('internship_ok')&&!personalHas('no_internship')){
      flags.splice(flags.indexOf(flag('no_internship')),1)
    }else if(personalHas('no_internship')&&!personalHas('internship_ok')){
      flags.splice(flags.indexOf(flag('internship_ok')),1)
    }else{
      const merged=[...new Set([...flag('no_internship').evidence,...flag('internship_ok').evidence])].slice(0,3)
      flags.splice(flags.indexOf(flag('no_internship')),1)
      Object.assign(flag('internship_ok'),{id:'internship_ok',tone:'note',label:'有条件实习',evidence:merged,conditional:true})
    }
  }
  if(has('no_clock')&&has('clock')){
    if(personalHas('no_clock')&&!personalHas('clock')){
      flags.splice(flags.indexOf(flag('clock')),1)
    }else if(personalHas('clock')&&!personalHas('no_clock')){
      flags.splice(flags.indexOf(flag('no_clock')),1)
    }else{
      const clockEv=flag('clock').evidence,noClockEv=flag('no_clock').evidence
      const explicitNoClock=noClockEv.some(text=>/实验室不打卡|不打卡/.test(text))
      const stipendOnlyCheckIn=clockEv.every(text=>/签到/.test(text)&&!/打卡|坐班/.test(text))
      if(explicitNoClock&&stipendOnlyCheckIn){
        flags.splice(flags.indexOf(flag('clock')),1)
      }else{
        const merged=[...new Set([...clockEv,...noClockEv])].slice(0,3)
        flags.splice(flags.indexOf(flag('no_clock')),1)
        Object.assign(flag('clock'),{id:'clock_partial',tone:'note',label:'弹性/部分打卡',evidence:merged,conditional:true})
      }
    }
  }
  if(has('personal')&&has('nominal')){
    if(personalHas('personal')&&!personalHas('nominal'))flags.splice(flags.indexOf(flag('nominal')),1)
    else flags.splice(flags.indexOf(flag('personal')),1)
  }
  if(has('clock')&&has('free_time')){
    if(personalHas('free_time')&&!personalHas('clock'))flags.splice(flags.indexOf(flag('clock')),1)
    else flags.splice(flags.indexOf(flag('free_time')),1)
  }
  if(has('no_paper')&&pool.some(item=>/学硕(?:需要?|要求)(?:发表|完成|有)?(?:小)?论文/.test(item.text)))Object.assign(flag('no_paper'),{tone:'note',label:'专硕不卡论文',conditional:true})
  const amount=stipendAmount(mentor)
  if(amount!=null&&amount>=1500&&!has('low_pay'))flags.push({id:'high_pay',tone:'good',label:`补助 ¥${amount}/月`,scope:'个人',evidence:sentencesOf(mentor.stipend_text).slice(0,2)})
  if(mentor.rating!=null&&mentor.rating<=2&&!has('not_recommended'))flags.push({id:'low_rating',tone:'bad',label:`口碑 ${mentor.rating}/5`,scope:'个人',evidence:[`培养体验评分 ${mentor.rating} / 5`]})
  if(mentor.can_supervise_doctoral)flags.push({id:'doctoral',tone:'qual',label:'可带博士',scope:'个人',evidence:[mentor.doctoral_evidence||'具有博士指导资格'].filter(Boolean)})

  // Actual day-to-day supervisor(s), only when other known mentors are named after a hand-over phrase.
  const supervisors=[]
  const seenSupervisors=new Set()
  const handoverRe=/交由|交给|转给|(?:主要|日常|实际)?由.{0,16}(?:指导|带|培养|负责|管理|接手)/gu
  for(const item of pool){
    handoverRe.lastIndex=0
    let match
    while((match=handoverRe.exec(item.text))!==null){
      const handover=match.index
      if(/不(?:交|由|是由)|并非由/.test(item.text.slice(Math.max(0,handover-3),handover+2)))continue
      const after=item.text.slice(handover,handover+26).split(/[，,。；;]/)[0]
      if(after.includes(mentor.name)||/^由(?:博士|博后|师兄|师姐)/.test(after))continue
      const hits=others
        .map(name=>({name,index:after.indexOf(name)}))
        .filter(found=>found.index>=0)
        .sort((a,b)=>a.index-b.index||b.name.length-a.name.length)
      let cursor=-1
      for(const hit of hits){
        if(hit.index<cursor)continue
        cursor=hit.index+hit.name.length
        if(!seenSupervisors.has(hit.name)){
          seenSupervisors.add(hit.name)
          supervisors.push({name:hit.name,evidence:item.text})
        }
      }
    }
  }
  const supervisor=supervisors.length?{name:supervisors[0].name,names:supervisors.map(s=>s.name),evidence:supervisors[0].evidence}:null
  if(supervisor&&!has('nominal')){
    if(has('personal'))flags.splice(flags.indexOf(flag('personal')),1)
    flags.push({id:'nominal',tone:'bad',label:'非本人带教',scope:'个人',evidence:[supervisor.evidence]})
  }
  if(!supervisor&&!has('nominal')&&(mentor.rating==null||mentor.rating>=4)&&((mentor.recommended_count??0)>=6||/初试第[1-5]名/.test(mentor.enrollment_signal||''))){
    const choiceEvidence=mentor.enrollment_signal||`名册${mentor.student_count}人（保研${mentor.recommended_count??0}、考研${mentor.exam_count??0}）`
    flags.push({id:'student_choice',tone:'good',label:'高分生源青睐',scope:'个人',evidence:[choiceEvidence]})
  }

  // Six-axis fingerprint; null means "no record", never a low score.
  const axis=(value,evidence)=>value==null?null:{value:clamp(value),evidence:evidence.filter(Boolean).slice(0,3)}
  const ev=id=>flag(id)?.evidence||[]
  const freedomSignals=['no_clock','free_time','holiday','clock','clock_partial','overtime'].filter(has)
  const mgmtFreedom=!freedomSignals.length?inferManagementFreedom(mentor):null
  const freedom=freedomSignals.length
    ?3+(has('no_clock')?1:0)+(has('free_time')?.8:0)+(has('holiday')?.4:0)-(has('clock')?1.2:0)-(has('overtime')?1:0)
    :(mgmtFreedom?mgmtFreedom.value:null)
  const freedomEvidence=freedomSignals.length?freedomSignals.flatMap(ev):(mgmtFreedom?.evidence||[])
  const internshipText=[...ev('internship_ok'),mentor.internship||''].join(' ')
  const internship=has('no_internship')&&!has('internship_ok')?1:has('internship_ok')?(/研一|随时|平时|自由|任何时候|鼓励/.test(internshipText)?5:/研二上|研二初/.test(internshipText)?4.5:/研二下(?!结束|六月底|暑假)|研二春/.test(internshipText)?4:/研二(?:下)?结束|研二(?:下)?六月底|研二暑|暑假/.test(internshipText)?3.5:/研三/.test(internshipText)?3:3.5)-(has('no_internship')||flag('internship_ok')?.conditional?1:0):null
  const radarAmount=amount!=null?amount:parseStudentStipendForRadar(mentor.stipend_text)
  const funding=radarAmount!=null
    ?(radarAmount>=2000?5:radarAmount>=1500?4.5:radarAmount>=1000?4:radarAmount>=700?3:radarAmount>=400?2:1.5)+(has('resources')?.5:0)-(has('low_pay')?.5:0)
    :has('low_pay')?1.5:has('resources')?4:null
  const guidance=has('personal')||has('nominal')?3+(has('personal')?1.5:0)-(has('nominal')?1.8:0):null
  const academicSource=[mentor.academic_summary,mentor.profile_evidence].filter(Boolean).join('\n')
  const ownAndTeamText=pool.map(item=>item.text).join('\n')
  const hasFlagship=FLAGSHIP_ACADEMIC_RE.test(academicSource),hasTopPaper=TOP_PUBLICATION_RE.test(academicSource),hasNatProj=NATIONAL_PROJECT_RE.test(academicSource)||(mentor.group_lead===true&&has('resources'))
  const hasAcademicRecord=['paper_high','academic','engineering','no_paper'].some(has)||Boolean(mentor.can_supervise_doctoral)||hasFlagship||hasTopPaper||hasNatProj
  const research=hasAcademicRecord?3+(hasFlagship?1.1:0)+(hasTopPaper?0.9:0)+(hasNatProj?0.6:0)+(mentor.can_supervise_doctoral?0.4:0)+(has('academic')?0.6:0)+(has('paper_high')?0.6:0)-(has('engineering')&&!has('academic')&&!hasTopPaper?0.8:0)-(has('no_paper')&&!flag('no_paper')?.conditional&&!hasTopPaper?0.5:0)-(/导师本人没有研究项目|学术研究较少|缺少明确的研究方向/.test(ownAndTeamText)?1.0:0)-(/刚到北邮任教|新入职教师/.test(ownAndTeamText)&&!hasTopPaper?0.3:0):null
  const academicEvidence=sentencesOf(academicSource).filter(s=>FLAGSHIP_ACADEMIC_RE.test(s)||TOP_PUBLICATION_RE.test(s)||NATIONAL_PROJECT_RE.test(s)).slice(0,2)
  const fingerprint={
    reputation:axis(mentor.rating,[mentor.rating!=null?`培养体验评分 ${mentor.rating} / 5`:null,...ev('student_choice')]),
    freedom:axis(freedom,freedomEvidence),
    internship:axis(internship,[...ev('internship_ok'),...ev('no_internship')]),
    funding:axis(funding,[...sentencesOf(mentor.stipend_text).slice(0,2),...ev('resources'),...ev('low_pay')]),
    guidance:axis(guidance,[...ev('personal'),...ev('nominal')]),
    research:axis(research,[...academicEvidence,...ev('paper_high'),...ev('academic'),...ev('engineering'),...ev('no_paper'),mentor.can_supervise_doctoral?'具有博士指导资格':null]),
  }

  // A representative student voice: prefer the person's own relationship/overall sentence.
  const voices=own.map(item=>item.text).filter(text=>text.length>=10&&text.length<=70)
  const quote=voices.find(text=>/相处|评价|总体|整体|为人|待人|人很|性格|氛围|推荐|口碑/.test(text))||voices.find(text=>/指导|尊重|压榨|骂|自由|轻松|累/.test(text))||voices[0]||null

  const sources=mentor.source_ids||[]
  const evidence={
    sources:sources.length,
    personal:Boolean(mentor.review_text||mentor.mentor_note),
    team:Boolean(mentor.group_context),
    level:mentor.review_text||mentor.mentor_note?(own.length>=6?'详实':'一般'):mentor.group_context?'仅团队资料':'暂无评价',
  }
  const order={bad:0,good:1,note:2,qual:3}
  flags.sort((a,b)=>(order[a.tone]??9)-(order[b.tone]??9))
  return {flags,fingerprint,supervisor,supervisors,quote,evidence,stipend:amount}
}

export const fingerprintAxes=[
  {key:'reputation',label:'学生口碑'},
  {key:'freedom',label:'时间自由'},
  {key:'internship',label:'实习友好'},
  {key:'funding',label:'经费补助'},
  {key:'guidance',label:'亲自指导'},
  {key:'research',label:'科研强度'},
]

export function flagText(insight,tone){return insight.flags.filter(flag=>flag.tone===tone).map(flag=>flag.label).join('、')||null}
