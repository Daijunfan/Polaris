export const QUICK_COLLEGES = [
  { value: '', label: '全部学院', short: '全部学院' },
  { value: '网络空间安全学院', label: '网络空间安全学院', short: '网安学院' },
  { value: '计算机学院', label: '计算机学院', short: '计算机学院' },
  { value: '人工智能学院', label: '人工智能学院', short: '人工智能学院' },
  { value: '软件学院', label: '软件学院', short: '软件学院' },
  { value: '信息与通信工程学院', label: '信息与通信工程学院', short: '信通学院' },
  { value: '电子工程学院', label: '电子工程学院', short: '电子学院' },
  { value: '经济管理学院', label: '经济管理学院', short: '经管学院' },
]

export function compactCount(value) {
  const n = Number(value) || 0
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2).replace(/\.?0+$/, '')}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 1 : 1).replace(/\.0$/, '')}K`
  return String(Math.round(n))
}

export const SLASH_COMMANDS = [
  { id: 'avoid', cmd: '/避雷', label: '避雷排查', desc: '筛查负面评价集中的导师与风险原因', template: '帮我排查需要重点避雷的导师，逐条列出学生差评原因和依据：' },
  { id: 'duel', cmd: '/对决', label: '多导师对决', desc: '逐项比较口碑、补助、实习与毕业要求', template: '请把以下几位导师并排对决，对比口碑、实习、补助、管理方式和风险：' },
  { id: 'email', cmd: '/套磁信', label: '写套磁邮件', desc: '结合导师方向与个人画像生成套磁信', template: '请帮我给以下导师写一封高回复率的考研套磁邮件（未提供的个人信息留空）：' },
  { id: 'student', cmd: '/查学生', label: '查学生分数与去向', desc: '检索 2026 录取名册与初复试成绩', template: '帮我查询以下学生的导师归属、专业和初复试分数信息：' },
  { id: 'tier', cmd: '/冲稳保', label: '按分数冲稳保推荐', desc: '结合初试成绩分档推荐具体导师', template: '我的初试分数是 分，请结合历年录取数据按冲刺、稳妥、保底三档推荐具体导师：' },
  { id: 'pdf', cmd: '/导出PDF', label: '导出 PDF 报告', desc: '把当前讨论或筛选结果导出为 PDF 文件', template: '请把刚才整理好的导师名单导出为一份排版清晰的 PDF 报告。', autoSend: true },
  { id: 'xlsx', cmd: '/导出Excel', label: '导出 Excel 表格', desc: '导出可筛选的多列 Excel 电子表格', template: '请把刚才整理好的导师名单导出为 Excel 表格（.xlsx）。', autoSend: true },
]

export const WELCOME_CATEGORIES = [
  {
    id: 'recommend',
    label: '推荐好导师',
    tone: 'emerald',
    prompts: [
      '网安学院不打卡、能实习且补助较高的导师有哪些？',
      '计算机学院大模型与系统方向口碑最好的 5 位导师推荐',
      '帮我筛选管理宽松、尊重学生且不卡毕业的导师名单',
    ],
  },
  {
    id: 'avoid',
    label: '避雷与风险',
    tone: 'rose',
    prompts: [
      '计算机学院需要重点避雷的导师有哪些？逐一说明差评依据',
      '网安学院有哪些卡实习、打卡严格或有延毕风险的导师？',
      '汇总各学院学生明确“不推荐”的高风险导师及具体雷点',
    ],
  },
  {
    id: 'compare',
    label: '对比与对决',
    tone: 'indigo',
    prompts: [
      '把付俊松、杨文川、刘建毅放在一起对决：谁更适合就业？',
      '对比几位补助在 1500 元以上且允许研二实习的导师',
      '帮我整理一份就业友好型 vs 读博科研型导师双分类推荐表',
    ],
  },
  {
    id: 'email',
    label: '写套磁信',
    tone: 'amber',
    prompts: [
      '怎么写一封高回复率的考研套磁邮件？给出可直接套用的结构',
      '帮我给付俊松写一封贴合他研究方向的考研套磁信',
      '导师回复邮件约面谈后，最应该核实哪几个关键问题？',
    ],
  },
  {
    id: 'students',
    label: '查分数名册',
    tone: 'sky',
    prompts: [
      '统计网安学院 2026 录取名册里统考初试中位分与分段情况',
      '哪些导师名下全部是考研学生、保研占比最低？',
      '查一下 2026 名册中招生人数最多且对统考生友好的导师',
    ],
  },
]

export function groupChatsByTime(chats = []) {
  const pinned = []
  const today = []
  const yesterday = []
  const week = []
  const older = []
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfYesterday = startOfToday - 86400000
  const startOfWeek = startOfToday - 7 * 86400000
  for (const chat of chats) {
    if (chat.pinned) {
      pinned.push(chat)
      continue
    }
    const ts = Date.parse(chat.updatedAt || chat.createdAt || '') || 0
    if (ts >= startOfToday) today.push(chat)
    else if (ts >= startOfYesterday) yesterday.push(chat)
    else if (ts >= startOfWeek) week.push(chat)
    else older.push(chat)
  }
  return [
    pinned.length ? { id: 'pinned', label: '置顶', items: pinned } : null,
    today.length ? { id: 'today', label: '今天', items: today } : null,
    yesterday.length ? { id: 'yesterday', label: '昨天', items: yesterday } : null,
    week.length ? { id: 'week', label: '近 7 天', items: week } : null,
    older.length ? { id: 'older', label: '更早', items: older } : null,
  ].filter(Boolean)
}
