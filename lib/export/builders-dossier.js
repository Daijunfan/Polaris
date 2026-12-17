import { contactStatuses, fieldLabels, mentorComparisonFields } from '../fields.js'
import { formatAcademicSummary, formatTableField } from '../formatting.js'
import { fingerprintAxes } from '../insights.js'
import { formatDisciplineText } from '../presentation.js'
import {
  isInternalField,
  normalizeExportDocument,
  radarSvg,
  safePublicWebUrl,
  todayShanghai,
} from './model.js'
import {
  coerceFlagsArray,
  isPlainObject,
  ownLookup,
  safeNumber,
  safeString,
  sanitizeObjectArray,
} from './shared.js'

export function buildDossierDocument(options = {}) {
  const safeOpts = isPlainObject(options) ? options : {}
  const {
    insight,
    detail,
    match = null,
    fieldOptions = mentorComparisonFields,
    savedItem = null,
    includeNotes = true,
  } = safeOpts
  const showNotes = includeNotes !== false
  const safeInsight = isPlainObject(insight) ? insight : null
  const safeDetail = isPlainObject(detail) ? detail : null
  if (!safeInsight && !safeDetail) {
    throw new Error('缺少导师档案数据')
  }
  const name = safeString(safeInsight?.name) || safeString(safeDetail?.name) || '未知导师'
  const college = safeString(safeInsight?.college) || safeString(safeDetail?.college)
  const group = safeString(safeInsight?.group) || safeString(safeDetail?.group) || null
  const title = safeString(safeInsight?.title) || safeString(safeDetail?.professional_title) || safeString(safeDetail?.title) || null
  const rating = safeNumber(safeInsight?.rating) ?? safeNumber(safeDetail?.rating) ?? null
  const doctoral = Boolean(safeInsight?.doctoral ?? safeDetail?.can_supervise_doctoral)
  const directions = safeString(safeInsight?.directions) || safeString(safeDetail?.personal_directions) || safeString(safeDetail?.directions) || null
  const flags = coerceFlagsArray(safeInsight?.flags).filter(f => f.label)
  const bad = flags.filter(f => f.tone === 'bad')
  const good = flags.filter(f => f.tone === 'good')
  const notes = flags.filter(f => f.tone === 'note')
  const fingerprint = isPlainObject(safeInsight?.fingerprint) ? safeInsight.fingerprint : {}
  const detailSources = sanitizeObjectArray(safeDetail?.sources)
  const rawEv = isPlainObject(safeInsight?.evidence) ? safeInsight.evidence : null
  const evidence = rawEv
    ? { sources: safeNumber(rawEv.sources, detailSources.length), level: safeString(rawEv.level) || '暂无评价' }
    : { sources: detailSources.length, level: '暂无评价' }
  const students = safeNumber(safeInsight?.students) ?? safeNumber(safeDetail?.student_count) ?? null
  const exam = safeNumber(safeInsight?.exam) ?? safeNumber(safeDetail?.exam_count) ?? null
  const recommended = safeNumber(safeInsight?.recommended) ?? safeNumber(safeDetail?.recommended_count) ?? null
  const safeMatch = isPlainObject(match) ? match : null
  const matchScoreVal = safeNumber(safeMatch?.score)
  const matchHits = Array.isArray(safeMatch?.hits) ? safeMatch.hits.map(x => safeString(x)).filter(Boolean) : []
  const matchMisses = Array.isArray(safeMatch?.misses) ? safeMatch.misses.map(x => safeString(x)).filter(Boolean) : []
  const rawSupervisor = isPlainObject(safeInsight?.supervisor) ? safeInsight.supervisor : null
  const safeSupervisor = rawSupervisor && safeString(rawSupervisor.name)
    ? { name: safeString(rawSupervisor.name), evidence: safeString(rawSupervisor.evidence) }
    : null

  const summaryCards = [
    { label: '学院 / 组别', value: [college, group].filter(Boolean).join(' · ') || '—' },
    { label: '职称 / 资格', value: [title, doctoral ? '博士生导师' : null].filter(Boolean).join(' · ') || '—' },
    { label: '培养体验评分', value: rating != null ? `${rating} / 5` : '暂无评分' },
    { label: '评价完整度', value: `${evidence.level || '暂无评价'}（${evidence.sources ?? 0} 项来源）` },
  ]
  if (matchScoreVal != null) {
    summaryCards.push({ label: '画像契合度', value: `${matchScoreVal}%` })
  }
  if (students != null) {
    summaryCards.push({ label: '2026 名册人数', value: `${students} 人（研${exam ?? 0} / 保${recommended ?? 0}）` })
  }

  const sections = []

  const insightEmail = safeString(safeInsight?.email) || safeString(safeDetail?.contact_email)
  const insightHomepage = typeof safeInsight?.homepage === 'string' && safeInsight.homepage.trim()
    ? safeInsight.homepage
    : (typeof safeDetail?.homepage_url === 'string' ? safeDetail.homepage_url : '')
  const introKv = [
    directions && { label: '研究方向', value: formatDisciplineText(directions) },
    insightEmail && { label: '公开邮箱', value: insightEmail },
    insightHomepage && safePublicWebUrl(insightHomepage) && { label: '官网主页', value: insightHomepage },
    safeMatch && {
      label: '画像契合说明',
      value: [
        matchScoreVal != null ? `契合度 ${matchScoreVal}%` : null,
        matchHits.length ? `满足：${matchHits.join('、')}` : null,
        matchMisses.length ? `冲突：${matchMisses.join('、')}` : null,
      ].filter(Boolean).join('；'),
    },
  ].filter(Boolean)

  sections.push({
    heading: '个人简介与方向联系',
    level: 2,
    kvPairs: introKv,
    quote: safeString(safeInsight?.quote) || null,
    quoteLabel: '学生评价归纳',
    callout: safeSupervisor
      ? { title: `实际带教提示：${safeSupervisor.name}`, text: safeSupervisor.evidence, tone: 'bad' }
      : null,
  })

  const hasFingerprint = fingerprintAxes.some(ax => isPlainObject(fingerprint[ax.key]))
  if (hasFingerprint) {
    sections.push({
      heading: '六维培养画像',
      level: 2,
      radarSvg: radarSvg([{ name, fingerprint }], { size: 224, showLabels: true }),
      kvPairs: fingerprintAxes.map(ax => {
        const fpAxis = isPlainObject(fingerprint[ax.key]) ? fingerprint[ax.key] : null
        const fpVal = safeNumber(fpAxis?.value)
        const fpEvidence = Array.isArray(fpAxis?.evidence) ? fpAxis.evidence.map(e => safeString(e)).filter(Boolean) : []
        return {
          label: ax.label,
          value: fpVal != null
            ? `${fpVal} / 5${fpEvidence.length ? `（${fpEvidence.join('；')}）` : ''}`
            : '暂无评价记录',
        }
      }),
    })
  }

  sections.push({
    heading: '评价标签与风险提示',
    level: 2,
    badges: flags.map(f => ({
      label: f.scope === '团队' ? `${f.label}[组]` : f.label,
      tone: f.tone,
      detail: f.evidence.join('；'),
    })),
    bullets: [
      ...bad.map(f => `[风险] **${f.label}**${f.scope === '团队' ? '（团队资料）' : ''}：${f.evidence.join('；')}`),
      ...good.map(f => `[认可] **${f.label}**${f.scope === '团队' ? '（团队资料）' : ''}：${f.evidence.join('；')}`),
      ...notes.map(f => `[留意] **${f.label}**：${f.evidence.join('；')}`),
    ],
    paragraphs: !flags.length ? ['暂无具体标签归纳，详见下方指导学科与公开资料。'] : [],
  })

  const detailInternship = safeString(safeDetail?.internship)
  const detailStipend = safeString(safeDetail?.stipend_text)
  const detailManagement = safeString(safeDetail?.management)
  const detailGraduation = safeString(safeDetail?.graduation)
  const trainFacts = [
    detailInternship && { label: '实习安排', value: detailInternship },
    detailStipend && { label: '补助标准', value: detailStipend },
    detailManagement && { label: '日常管理', value: detailManagement },
    detailGraduation && { label: '毕业与去向', value: detailGraduation },
  ].filter(Boolean)
  if (trainFacts.length) {
    sections.push({
      heading: '培养细节记录',
      level: 2,
      kvPairs: trainFacts,
    })
  }

  const admissionsText = [safeString(safeInsight?.doctoralPrograms), safeString(safeInsight?.admissions)].filter(Boolean).map(formatDisciplineText).join('\n')
  const rawAcademic = safeString(safeInsight?.academicSummary) || safeString(safeDetail?.academic_summary)
  const academicText = rawAcademic ? formatAcademicSummary(rawAcademic, title || '') : null
  const enrollmentText = safeString(safeInsight?.enrollmentSignal) || safeString(safeDetail?.enrollment_signal)
  const biographyText = safeString(safeInsight?.biography)
  const projectsText = safeString(safeInsight?.projects)
  const achievementsText = safeString(safeInsight?.achievements)
  const suppCards = [
    admissionsText && { label: '指导学科与招生专业', value: admissionsText },
    academicText && { label: '学术与科研平台', value: academicText },
    enrollmentText && { label: '生源与学生选择', value: enrollmentText },
    biographyText && { label: '教师简介', value: formatDisciplineText(biographyText) },
    projectsText && { label: '科研项目', value: formatDisciplineText(projectsText) },
    achievementsText && { label: '代表性成果与奖项', value: formatDisciplineText(achievementsText) },
  ].filter(Boolean)
  if (suppCards.length) {
    sections.push({
      heading: '学术背景与公开档案',
      level: 2,
      kvPairs: suppCards,
    })
  }

  const safeSavedItem = isPlainObject(savedItem) ? savedItem : null
  const effectiveSaved = showNotes
    ? (safeSavedItem || (safeString(safeDetail?.note) || safeString(safeDetail?.status) || safeString(safeDetail?.contact_status) ? safeDetail : null))
    : null
  let savedStatusText = ''
  let savedNoteText = ''
  if (effectiveSaved) {
    savedNoteText = safeString(effectiveSaved.note)
    const savedContactStatus = safeString(effectiveSaved.contact_status)
    const statusKey = safeString(effectiveSaved.status)
    if (savedNoteText || savedContactStatus || statusKey) {
      const statusLabel = statusKey ? ownLookup(contactStatuses, statusKey, statusKey) : statusKey
      savedStatusText = savedContactStatus || statusLabel || '待比较'
      sections.push({
        heading: '我的候选库记录',
        level: 2,
        kvPairs: [{ label: '联系进度', value: savedStatusText }],
        callout: savedNoteText ? { title: '个人备注', text: savedNoteText, tone: 'note' } : null,
      })
    }
  }

  // Excel-only multi-sheet tables (avoid duplicating narrative sections in PDF/Word/HTML/MD/TXT)
  const overviewRows = [
    { field: '导师姓名', value: name },
    { field: '所在学院', value: college },
    ...(group ? [{ field: '招生组', value: group }] : []),
    ...(title ? [{ field: '职称', value: title }] : []),
    { field: '培养体验评分', value: rating != null ? `${rating} / 5` : '暂无评分' },
    { field: '可指导博士', value: doctoral ? '是' : '否' },
    ...(directions ? [{ field: '研究方向', value: formatDisciplineText(directions) }] : []),
    ...(insightEmail ? [{ field: '公开邮箱', value: insightEmail }] : []),
    ...(insightHomepage && safePublicWebUrl(insightHomepage) ? [{ field: '官网主页', value: insightHomepage }] : []),
    ...(matchScoreVal != null ? [{ field: '画像契合度', value: `${matchScoreVal}%` }] : []),
    ...(showNotes && savedStatusText ? [{ field: '我的联系进度', value: savedStatusText }] : []),
    ...(showNotes && savedNoteText ? [{ field: '我的个人备注', value: savedNoteText }] : []),
  ]
  const safeFieldOptions = Array.isArray(fieldOptions) ? fieldOptions : []
  if (safeDetail) {
    for (const rawOpt of safeFieldOptions) {
      const f = typeof rawOpt === 'string'
        ? { key: rawOpt, label: ownLookup(fieldLabels, rawOpt, rawOpt) }
        : (isPlainObject(rawOpt) ? rawOpt : null)
      if (!f || typeof f.key !== 'string' || !f.key || isInternalField(f)) continue
      if (['rating', 'green_flags', 'red_flags', 'actual_supervisor'].includes(f.key)) continue
      if (!showNotes && ['contact_status', 'note', 'status'].includes(f.key)) continue
      const rawVal = Object.hasOwn(safeDetail, f.key) ? safeDetail[f.key] : undefined
      if (rawVal == null || rawVal === '') continue
      const formatted = typeof rawVal === 'string'
        ? formatTableField(f.key, rawVal, title || '')
        : typeof rawVal === 'number'
          ? (Number.isFinite(rawVal) ? rawVal : null)
          : typeof rawVal === 'boolean'
            ? rawVal
            : (safeString(rawVal) || null)
      if (formatted == null || formatted === '') continue
      const fieldLabel = safeString(f.label) || ownLookup(fieldLabels, f.key, f.key)
      overviewRows.push({ field: fieldLabel, value: formatted })
    }
  }

  const tables = [
    {
      sheetName: '导师概览',
      title: `${name}（${college}）档案总览`,
      description: '基础信息、评分、方向与原始公开字段汇总',
      excelOnly: true,
      isNarrativeOverview: true,
      columns: [
        { key: 'field', label: '档案项目', type: 'string' },
        { key: 'value', label: '内容', type: 'string' },
      ],
      rows: overviewRows,
    },
  ]

  const dimAndFlagRows = [
    ...fingerprintAxes.map(ax => {
      const fpAxis = isPlainObject(fingerprint[ax.key]) ? fingerprint[ax.key] : null
      const fpVal = safeNumber(fpAxis?.value)
      const fpEvidence = Array.isArray(fpAxis?.evidence) ? fpAxis.evidence.map(e => safeString(e)).filter(Boolean) : []
      return {
        category: '六维画像',
        item: ax.label,
        score_or_tone: fpVal,
        scope: '综合',
        evidence: fpEvidence.join('；') || '暂无记录',
      }
    }),
    ...flags.map(f => ({
      category: '评价标签',
      item: f.label,
      score_or_tone: f.tone === 'bad' ? '风险提示' : f.tone === 'good' ? '正面认可' : f.tone === 'qual' ? '培养资质' : '值得留意',
      scope: f.scope || '个人',
      evidence: f.evidence.join('；'),
    })),
  ]
  if (dimAndFlagRows.length) {
    tables.push({
      sheetName: '六维画像与评价标签',
      title: `${name} 六维画像与评价依据`,
      description: '各维度分值（1–5）及对应学生/团队评价原句',
      excelOnly: true,
      columns: [
        { key: 'category', label: '类别', type: 'string' },
        { key: 'item', label: '维度 / 标签', type: 'string' },
        { key: 'score_or_tone', label: '分值 / 性质', type: 'unknown' },
        { key: 'scope', label: '来源范围', type: 'string' },
        { key: 'evidence', label: '评价依据', type: 'string' },
      ],
      rows: dimAndFlagRows,
    })
  }

  if (trainFacts.length || suppCards.length) {
    tables.push({
      sheetName: '培养与公开档案',
      title: `${name} 培养细节与公开学术档案`,
      description: '实习、补助、管理、毕业要求及官网科研招生资料',
      excelOnly: true,
      columns: [
        { key: 'section', label: '类别', type: 'string' },
        { key: 'item', label: '项目', type: 'string' },
        { key: 'content', label: '详细内容', type: 'string' },
      ],
      rows: [
        ...trainFacts.map(kv => ({ section: '培养细节', item: kv.label, content: kv.value })),
        ...suppCards.map(kv => ({ section: '公开学术', item: kv.label, content: kv.value })),
      ],
    })
  }

  return normalizeExportDocument({
    title: `${name} · 导师完整档案`,
    subtitle: `${todayShanghai()} · 北极星 Polaris · ${[college, group, title].filter(Boolean).join(' · ')}`,
    kind: 'dossier',
    summaryCards,
    sections,
    tables,
    sources: detailSources,
  })
}
