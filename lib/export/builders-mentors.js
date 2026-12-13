import {
  contactStatuses,
  defaultComparisonFields,
  differingComparisonFields,
  fieldLabels,
} from '../fields.js'
import { fingerprintAxes, flagText } from '../insights.js'
import { matchScore } from '../match.js'
import { filterMentors, shortCollegeName, splitMentorColleges } from '../mentor-filters.js'
import { hasProfile, profileOptions } from '../profile.js'
import { escapeXml, formatTableField } from '../formatting.js'
import {
  RADAR_COLORS,
  dedupeSources,
  isInternalField,
  normalizeExportDocument,
  radarSvg,
  todayShanghai,
} from './model.js'
import { PRESET_META } from './presets.js'
import { coerceFlagsArray, isPlainObject, ownLookup, safeNumber, safeString, sanitizeObjectArray } from './shared.js'

export { PRESET_META }

const VALID_PROFILE_GOALS = new Set(profileOptions.goal.map(g => g.value))
const VALID_PROFILE_STAGES = new Set(profileOptions.stage.map(s => s.value))
const VALID_PROFILE_MUSTS = new Set(profileOptions.musts.map(m => m.value))

function coerceStr(value, fallback = '') {
  return typeof value === 'string' ? value : (value == null ? fallback : safeString(value, fallback))
}

function coerceOptStr(value) {
  if (typeof value === 'string') return value
  if (value == null) return null
  const s = safeString(value)
  return s || null
}

function safeComparableValue(val, seen = new WeakSet()) {
  if (val == null) return null
  if (typeof val === 'string' || typeof val === 'boolean') return val
  if (typeof val === 'number') return Number.isFinite(val) ? val : null
  if (typeof val === 'bigint') return val.toString()
  if (Array.isArray(val)) {
    if (seen.has(val)) return null
    seen.add(val)
    return val.map(item => safeComparableValue(item, seen))
  }
  return safeString(val) || null
}

export function resolvePresetFilter(preset, options = {}) {
  const safeOpts = options && typeof options === 'object' && !Array.isArray(options) ? options : {}
  const {
    allMentors = [],
    query = '',
    colleges = [],
    extraFilters = [],
    directionMode = 'and',
  } = safeOpts
  const key = safeString(preset).trim()
  const meta = ownLookup(PRESET_META, key)
  if (!meta) {
    throw new Error(`不支持的预设导出类型：${key || '空'}`)
  }
  const safeExtraFilters = Array.isArray(extraFilters) ? extraFilters.filter(f => typeof f === 'string' && f) : []
  const combinedFilters = [...new Set([...(meta.filters || []), ...safeExtraFilters])]
  const safeMentors = sanitizeObjectArray(allMentors).map(m => ({
    ...m,
    name: coerceStr(m.name),
    college: coerceStr(m.college),
    title: coerceOptStr(m.title),
    professional_title: coerceOptStr(m.professional_title),
    group: coerceOptStr(m.group),
    directions: coerceOptStr(m.directions),
    academicSummary: coerceOptStr(m.academicSummary),
    academic_summary: coerceOptStr(m.academic_summary),
    enrollmentSignal: coerceOptStr(m.enrollmentSignal),
    enrollment_signal: coerceOptStr(m.enrollment_signal),
    research_areas: coerceOptStr(m.research_areas),
    personal_directions: coerceOptStr(m.personal_directions),
    email: coerceOptStr(m.email),
    contact_email: coerceOptStr(m.contact_email),
    rating: safeNumber(m.rating),
    stipend: safeNumber(m.stipend),
    stipend_monthly_min: safeNumber(m.stipend_monthly_min),
    stipend_monthly_max: safeNumber(m.stipend_monthly_max),
    ...(m.flags !== undefined ? { flags: coerceFlagsArray(m.flags) } : {}),
  }))
  const safeColleges = Array.isArray(colleges) ? colleges.filter(c => typeof c === 'string' && c) : []
  const safeQuery = safeString(query)
  const safeDirectionMode = directionMode === 'or' ? 'or' : 'and'
  const mentors = meta.scope === 'mentors' && safeMentors.length
    ? filterMentors(safeMentors, {
        query: safeQuery,
        colleges: safeColleges,
        filters: combinedFilters,
        directionMode: safeDirectionMode,
      })
    : []
  return {
    ...meta,
    filters: combinedFilters,
    mentors,
  }
}

function resolveInsightMap(insights) {
  if (!insights || typeof insights !== 'object') return { byNameCollege: null, byKey: null }
  if (isPlainObject(insights.mentors)) {
    const validEntries = Object.values(insights.mentors).filter(isPlainObject)
    let byKey = null
    if (insights.byKey instanceof Map) {
      byKey = insights.byKey
    } else {
      byKey = new Map(validEntries.filter(m => typeof m.key === 'string' && m.key).map(m => [m.key, m]))
    }
    return { byNameCollege: insights.mentors, byKey }
  }
  if (Array.isArray(insights)) {
    const byNameCollege = {}
    const byKey = new Map()
    for (const item of insights) {
      if (!isPlainObject(item)) continue
      const itemCollege = safeString(item.college)
      const itemName = safeString(item.name)
      if (itemCollege && itemName) byNameCollege[`${itemCollege}:${itemName}`] = item
      if (typeof item.key === 'string' && item.key) byKey.set(item.key, item)
    }
    return { byNameCollege, byKey }
  }
  const validEntries = Object.values(insights).filter(isPlainObject)
  const byKey = new Map(validEntries.filter(m => typeof m.key === 'string' && m.key).map(m => [m.key, m]))
  return { byNameCollege: insights, byKey }
}

function lookupInsight(row, insightMaps) {
  if (!isPlainObject(row)) return null
  if (isPlainObject(row.fingerprint) && Array.isArray(row.flags)) return row
  const { byNameCollege, byKey } = insightMaps
  if (typeof row.key === 'string' && row.key && byKey?.has(row.key)) {
    const hit = byKey.get(row.key)
    return isPlainObject(hit) ? hit : null
  }
  const rowCollege = safeString(row.college)
  const rowName = safeString(row.name)
  if (rowCollege && rowName) {
    const hit = ownLookup(byNameCollege, `${rowCollege}:${rowName}`)
    if (isPlainObject(hit)) return hit
  }
  return null
}

function safeFlagText(insight, tone) {
  if (!isPlainObject(insight)) return null
  const flags = coerceFlagsArray(insight.flags).filter(f => f.label)
  if (!flags.length) return null
  return flagText({ flags }, tone)
}

function buildWorkspaceMap(workspaceItems) {
  const map = new Map()
  if (!workspaceItems || typeof workspaceItems !== 'object') return map
  if (Array.isArray(workspaceItems) || Array.isArray(workspaceItems.items)) {
    const items = Array.isArray(workspaceItems) ? workspaceItems : workspaceItems.items
    for (const item of items) {
      if (!isPlainObject(item)) continue
      if (typeof item.key === 'string' && item.key) map.set(item.key, item)
      const itemCollege = safeString(item.college)
      const itemName = safeString(item.name)
      if (itemCollege && itemName) map.set(`${itemCollege}:${itemName}`, item)
    }
    return map
  }
  for (const [k, item] of Object.entries(workspaceItems)) {
    if (!isPlainObject(item)) continue
    map.set(k, item)
    if (typeof item.key === 'string' && item.key) map.set(item.key, item)
    const itemCollege = safeString(item.college)
    const itemName = safeString(item.name)
    if (itemCollege && itemName) map.set(`${itemCollege}:${itemName}`, item)
  }
  return map
}

function distributionBarSvg(title, entries) {
  if (!entries.length) return ''
  const cleanEntries = entries
    .map(r => ({ label: safeString(r?.label), count: safeNumber(r?.count, 0) }))
    .filter(r => r.label)
  if (!cleanEntries.length) return ''
  const max = Math.max(...cleanEntries.map(r => r.count), 1)
  const height = cleanEntries.length * 36 + 28
  const bars = cleanEntries.map((row, idx) => {
    const barW = Math.max(4, Math.round((row.count / max) * 360))
    const shortLabel = row.label.length > 15 ? `${row.label.slice(0, 14)}…` : row.label
    const yText = idx * 36 + 22
    const yRect = idx * 36 + 8
    return [
      `<text x="0" y="${yText}" font-family="PingFang SC, Hiragino Sans GB, Microsoft YaHei, Noto Sans CJK SC, sans-serif" font-size="12.5" fill="#334155">${escapeXml(shortLabel)}</text>`,
      `<rect x="216" y="${yRect}" width="360" height="18" rx="5" fill="#f1f5f9"/>`,
      `<rect x="216" y="${yRect}" width="${barW}" height="18" rx="5" fill="#1d4b8f"/>`,
      `<text x="${224 + barW}" y="${yText}" font-family="PingFang SC, Hiragino Sans GB, Microsoft YaHei, Noto Sans CJK SC, sans-serif" font-size="12.5" font-weight="600" fill="#0f172a">${row.count}</text>`,
    ].join('')
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 ${height}" width="680" height="${height}" role="img" aria-label="${escapeXml(title)}">${bars}</svg>`
}

function buildFingerprintSheet(rowsWithInsights) {
  const scored = rowsWithInsights.filter(item =>
    isPlainObject(item.insight?.fingerprint) && fingerprintAxes.some(ax => isPlainObject(item.insight.fingerprint[ax.key])),
  )
  if (!scored.length) return null
  return {
    sheetName: '六维画像分值',
    title: '六维培养画像分值（1–5 分制，空值表示暂无记录）',
    description: '基于学生与团队评价归纳的六个维度分值，可用于筛选与横向比较。',
    columns: [
      { key: 'name', label: '导师', type: 'string' },
      { key: 'college', label: '学院', type: 'string' },
      ...fingerprintAxes.map(ax => ({ key: `score_${ax.key}`, label: ax.label, type: 'number' })),
      { key: 'evidence_sources', label: '参考来源数', type: 'number' },
      { key: 'evidence_level', label: '评价完整度', type: 'string' },
    ],
    rows: scored.map(({ row, insight }) => {
      const ev = isPlainObject(insight.evidence) ? insight.evidence : null
      const entry = {
        name: safeString(row.name),
        college: safeString(row.college),
        evidence_sources: safeNumber(ev?.sources),
        evidence_level: safeString(ev?.level) || '暂无评价',
      }
      for (const ax of fingerprintAxes) {
        entry[`score_${ax.key}`] = isPlainObject(insight.fingerprint?.[ax.key])
          ? safeNumber(insight.fingerprint[ax.key].value)
          : null
      }
      return entry
    }),
  }
}

export function buildFromMentors(options = {}) {
  const safeOpts = isPlainObject(options) ? options : {}
  const {
    rows = [],
    insights,
    title: rawTitle = '北极星导师清单',
    subtitle: rawSubtitle,
    filtersApplied = [],
    fields,
    includeNotes = true,
    workspaceItems = [],
    profile = null,
    matchFn = matchScore,
    sources = [],
  } = safeOpts

  const title = safeString(rawTitle) || '北极星导师清单'
  const subtitle = safeString(rawSubtitle)
  const safeRows = sanitizeObjectArray(rows)
  const safeFiltersApplied = Array.isArray(filtersApplied) ? filtersApplied.map(f => safeString(f)).filter(Boolean) : []
  const insightMaps = resolveInsightMap(insights)
  const wsMap = buildWorkspaceMap(workspaceItems)
  const safeProfile = isPlainObject(profile)
    ? {
        ...profile,
        goal: typeof profile.goal === 'string' && VALID_PROFILE_GOALS.has(profile.goal) ? profile.goal : null,
        stage: typeof profile.stage === 'string' && VALID_PROFILE_STAGES.has(profile.stage) ? profile.stage : null,
        score: safeNumber(profile.score),
        colleges: Array.isArray(profile.colleges)
          ? profile.colleges.filter(c => typeof c === 'string' && c.trim()).map(c => c.trim())
          : [],
        musts: Array.isArray(profile.musts)
          ? profile.musts.filter(m => typeof m === 'string' && VALID_PROFILE_MUSTS.has(m))
          : [],
        interests: typeof profile.interests === 'string' ? profile.interests : '',
        program: typeof profile.program === 'string' ? profile.program : null,
        notes: typeof profile.notes === 'string' ? profile.notes : '',
      }
    : null
  const useProfile = Boolean(safeProfile && hasProfile(safeProfile))
  const safeMatchFn = typeof matchFn === 'function' ? matchFn : matchScore

  const enriched = safeRows.map(raw => {
    const insight = lookupInsight(raw, insightMaps)
    const rawKey = typeof raw.key === 'string' ? raw.key : ''
    const rawCollege = safeString(raw.college)
    const rawName = safeString(raw.name)
    const saved = (rawKey ? wsMap.get(rawKey) : null) || (rawCollege && rawName ? wsMap.get(`${rawCollege}:${rawName}`) : null)
    const safeFingerprint = isPlainObject(insight?.fingerprint)
      ? Object.fromEntries(
          Object.entries(insight.fingerprint).map(([k, v]) => {
            if (!isPlainObject(v)) return [k, null]
            const numVal = safeNumber(v.value)
            return [k, numVal != null ? { ...v, value: numVal } : null]
          }),
        )
      : {}
    const matchInput = insight
      ? {
          ...insight,
          college: safeString(insight.college) || rawCollege,
          directions: coerceOptStr(insight.directions),
          academicSummary: coerceOptStr(insight.academicSummary),
          quote: coerceOptStr(insight.quote),
          rating: safeNumber(insight.rating),
          flags: coerceFlagsArray(insight.flags),
          fingerprint: safeFingerprint,
          evidence: isPlainObject(insight.evidence)
            ? {
                ...insight.evidence,
                sources: safeNumber(insight.evidence.sources, 0),
                level: safeString(insight.evidence.level),
              }
            : null,
        }
      : null
    const match = useProfile && matchInput ? safeMatchFn(matchInput, safeProfile) : null
    const doctoralFlag = raw.can_supervise_doctoral ?? insight?.doctoral ?? false
    const greenFlags = raw.green_flags != null ? (safeString(raw.green_flags) || null) : safeFlagText(insight, 'good')
    const redFlags = raw.red_flags != null ? (safeString(raw.red_flags) || null) : safeFlagText(insight, 'bad')
    const watchFlags = raw.watch_flags != null ? (safeString(raw.watch_flags) || null) : safeFlagText(insight, 'note')
    const supervisor = raw.actual_supervisor != null
      ? (safeString(raw.actual_supervisor) || null)
      : (isPlainObject(insight?.supervisor) ? (safeString(insight.supervisor.name) || null) : null)
    const savedStatus = safeString(saved?.status)
    const rawStatus = safeString(raw.status)
    const contactStatus = includeNotes
      ? (saved
        ? (safeString(saved.contact_status) || (savedStatus ? ownLookup(contactStatuses, savedStatus, savedStatus) : ''))
        : (safeString(raw.contact_status) || (rawStatus ? ownLookup(contactStatuses, rawStatus, rawStatus) : '')))
      : ''
    const note = includeNotes ? (safeString(saved?.note) || safeString(raw.note)) : ''

    const extraPublic = {}
    const copyPublicFields = obj => {
      if (!isPlainObject(obj)) return
      for (const [k, v] of Object.entries(obj)) {
        if (
          !k ||
          k === '__proto__' ||
          k === 'constructor' ||
          k === 'prototype' ||
          isInternalField(k) ||
          (!includeNotes && (k === 'note' || k === 'personal_note' || k === 'contact_status' || k === 'status'))
        ) {
          continue
        }
        if (v !== undefined && v !== null && !isPlainObject(v) && !Array.isArray(v)) {
          extraPublic[k] = safeComparableValue(v)
        }
      }
    }
    copyPublicFields(insight)
    copyPublicFields(raw)

    return {
      row: {
        ...extraPublic,
        name: rawName || '未知导师',
        college: rawCollege,
        group: coerceOptStr(raw.group) ?? coerceOptStr(insight?.group) ?? null,
        professional_title: coerceOptStr(raw.professional_title) ?? coerceOptStr(raw.title) ?? coerceOptStr(insight?.title) ?? null,
        rating: safeNumber(raw.rating) ?? safeNumber(insight?.rating) ?? null,
        can_supervise_doctoral: Boolean(doctoralFlag),
        green_flags: greenFlags,
        red_flags: redFlags,
        watch_flags: watchFlags,
        actual_supervisor: supervisor,
        personal_directions: coerceOptStr(raw.personal_directions) ?? coerceOptStr(raw.directions) ?? coerceOptStr(insight?.directions) ?? null,
        directions: coerceOptStr(raw.directions) ?? coerceOptStr(insight?.directions) ?? null,
        research_areas: coerceOptStr(raw.research_areas) ?? coerceOptStr(insight?.research_areas) ?? coerceOptStr(insight?.directions) ?? null,
        academic_summary: coerceOptStr(raw.academic_summary) ?? coerceOptStr(insight?.academicSummary) ?? null,
        enrollment_signal: coerceOptStr(raw.enrollment_signal) ?? coerceOptStr(insight?.enrollmentSignal) ?? null,
        management: coerceOptStr(raw.management) ?? coerceOptStr(insight?.management) ?? null,
        internship: coerceOptStr(raw.internship) ?? coerceOptStr(insight?.internship) ?? null,
        graduation: coerceOptStr(raw.graduation) ?? coerceOptStr(insight?.graduation) ?? null,
        stipend_text: coerceOptStr(raw.stipend_text) ?? coerceOptStr(insight?.stipend_text) ?? null,
        stipend_monthly_min: safeNumber(raw.stipend_monthly_min) ?? safeNumber(insight?.stipend_monthly_min) ?? safeNumber(insight?.stipendMonthlyMin) ?? null,
        stipend_monthly_max: safeNumber(raw.stipend_monthly_max) ?? safeNumber(insight?.stipend_monthly_max) ?? safeNumber(insight?.stipendMonthlyMax) ?? null,
        student_count: safeNumber(raw.student_count) ?? safeNumber(insight?.students) ?? null,
        exam_count: safeNumber(raw.exam_count) ?? safeNumber(insight?.exam) ?? null,
        recommended_count: safeNumber(raw.recommended_count) ?? safeNumber(insight?.recommended) ?? null,
        score_first_max: safeNumber(raw.score_first_max) ?? safeNumber(insight?.score_first_max) ?? safeNumber(insight?.scoreFirstMax) ?? null,
        score_first_mean: safeNumber(raw.score_first_mean) ?? safeNumber(insight?.score_first_mean) ?? safeNumber(insight?.scoreFirstMean) ?? null,
        score_first_median: safeNumber(raw.score_first_median) ?? safeNumber(insight?.score_first_median) ?? safeNumber(insight?.scoreFirstMedian) ?? null,
        score_first_min: safeNumber(raw.score_first_min) ?? safeNumber(insight?.score_first_min) ?? safeNumber(insight?.scoreFirstMin) ?? null,
        contact_email: coerceOptStr(raw.contact_email) ?? coerceOptStr(raw.email) ?? coerceOptStr(insight?.email) ?? null,
        email: coerceOptStr(raw.email) ?? coerceOptStr(raw.contact_email) ?? coerceOptStr(insight?.email) ?? null,
        homepage: coerceOptStr(raw.homepage) ?? coerceOptStr(raw.url) ?? coerceOptStr(insight?.homepage) ?? null,
        url: coerceOptStr(raw.url) ?? coerceOptStr(raw.homepage) ?? coerceOptStr(insight?.homepage) ?? null,
        research_evidence: coerceOptStr(raw.research_evidence) ?? coerceOptStr(insight?.research_evidence) ?? null,
        profile_evidence: coerceOptStr(raw.profile_evidence) ?? coerceOptStr(insight?.profile_evidence) ?? null,
        doctoral_evidence: coerceOptStr(raw.doctoral_evidence) ?? coerceOptStr(insight?.doctoralPrograms) ?? coerceOptStr(insight?.doctoral_evidence) ?? null,
        match_score: safeNumber(match?.score),
        contact_status: contactStatus || null,
        note: note || null,
        sources: sanitizeObjectArray(raw.sources),
      },
      insight,
      match,
      saved,
    }
  })

  const hasSavedInfo = includeNotes && enriched.some(item => item.row.contact_status || item.row.note)
  const defaultCols = [
    'name',
    'college',
    'group',
    'professional_title',
    'rating',
    'can_supervise_doctoral',
    ...(useProfile ? ['match_score'] : []),
    'green_flags',
    'red_flags',
    'watch_flags',
    'actual_supervisor',
    'personal_directions',
    'management',
    'internship',
    'graduation',
    'stipend_text',
    'student_count',
    'exam_count',
    'recommended_count',
    ...(hasSavedInfo ? ['contact_status', 'note'] : []),
  ]

  const excludedPrivateKeys = includeNotes ? null : new Set(['note', 'personal_note', 'contact_status'])
  const safeFields = Array.isArray(fields)
    ? fields.filter(k => typeof k === 'string' && k && !isInternalField(k) && !excludedPrivateKeys?.has(k))
    : []
  const fieldKeys = safeFields.length
    ? [...new Set(['name', 'college', ...safeFields, ...(hasSavedInfo ? ['contact_status', 'note'] : [])])].filter(k => k && !isInternalField(k) && !excludedPrivateKeys?.has(k))
    : defaultCols

  const customLabels = {
    professional_title: '职称',
    group: '招生组',
    match_score: '画像契合度（%）',
    contact_status: '我的联系进度',
    note: '我的备注',
    email: '联系邮箱',
    homepage: '个人主页',
  }
  const KNOWN_NUMERIC_KEYS = new Set([
    'rating', 'student_count', 'exam_count', 'recommended_count', 'match_score',
    'stipend_monthly_min', 'stipend_monthly_max', 'score_first_max', 'score_first_mean',
    'score_first_median', 'score_first_min', 'score_reexam', 'score_total', 'exam_ratio', 'recommended_ratio',
  ])

  const columns = fieldKeys.map(key => {
    let type = 'string'
    if (key === 'can_supervise_doctoral') {
      type = 'boolean'
    } else if (KNOWN_NUMERIC_KEYS.has(key)) {
      type = 'number'
    } else {
      const nonNull = enriched.map(item => (Object.hasOwn(item.row, key) ? item.row[key] : null)).filter(v => v != null && v !== '')
      if (nonNull.length && nonNull.every(v => typeof v === 'number' && Number.isFinite(v))) type = 'number'
      else if (nonNull.length && nonNull.every(v => typeof v === 'boolean')) type = 'boolean'
    }
    return {
      key,
      label: ownLookup(customLabels, key) || ownLookup(fieldLabels, key, key),
      type,
    }
  })

  const colleges = new Set(enriched.flatMap(item => splitMentorColleges(item.row.college)))
  const rated = enriched.map(item => item.row.rating).filter(v => typeof v === 'number' && Number.isFinite(v))
  const avgRating = rated.length ? (rated.reduce((s, v) => s + v, 0) / rated.length).toFixed(2) : '—'
  const doctoralCount = enriched.filter(item => item.row.can_supervise_doctoral).length

  const summaryCards = [
    { label: '导师人数', value: `${enriched.length} 位` },
    { label: '涉及学院', value: `${colleges.size} 个` },
    { label: '平均评分', value: avgRating === '—' ? '暂无评分' : `${avgRating} / 5` },
    { label: '博导人数', value: `${doctoralCount} 位` },
  ]
  if (useProfile) {
    const matched = enriched.map(i => i.match?.score).filter(v => typeof v === 'number')
    if (matched.length) {
      summaryCards.push({
        label: '平均契合度',
        value: `${Math.round(matched.reduce((s, v) => s + v, 0) / matched.length)}%`,
      })
    }
  }

  const tables = [
    {
      sheetName: '导师清单',
      title,
      description: `共 ${enriched.length} 位导师`,
      columns,
      rows: enriched.map(item => item.row),
    },
  ]
  const fpSheet = buildFingerprintSheet(enriched)
  if (fpSheet) tables.push(fpSheet)

  const sections = []
  if (enriched.length > 0 && enriched.length <= 15) {
    sections.push({
      heading: '重点摘要',
      level: 2,
      bullets: enriched.map(({ row }) => {
        const bits = [
          row.college,
          row.rating != null ? `评分 ${row.rating}/5` : null,
          row.green_flags ? `优点：${row.green_flags}` : null,
          row.red_flags ? `风险：${row.red_flags}` : null,
        ].filter(Boolean)
        return `**${row.name}**（${bits.join(' · ')}）`
      }),
    })
  }

  const allSources = dedupeSources([
    ...sanitizeObjectArray(sources),
    ...enriched.flatMap(item => item.row.sources || []),
  ])

  return normalizeExportDocument({
    title,
    subtitle: subtitle || `${todayShanghai()} · 北极星 Polaris · 共 ${enriched.length} 位导师`,
    kind: 'mentors',
    summaryCards,
    filtersApplied: safeFiltersApplied,
    sections,
    tables,
    sources: allSources,
  })
}

export function buildComparisonDocument(options = {}) {
  const safeOpts = isPlainObject(options) ? options : {}
  const {
    rows = [],
    insights,
    fields = defaultComparisonFields,
    goal: rawGoal = '',
    snapshots = [],
    conclusion: rawConclusion = '',
    title: rawTitle = '导师对比分析报告',
    includeNotes = true,
    sources: extraSources = [],
  } = safeOpts
  const showNotes = includeNotes !== false

  const title = safeString(rawTitle) || '导师对比分析报告'
  const goal = safeString(rawGoal)
  const conclusion = safeString(rawConclusion)
  const safeRows = sanitizeObjectArray(rows)
  const safeSnapshots = sanitizeObjectArray(snapshots)
  const insightMaps = resolveInsightMap(insights)
  const rawFields = Array.isArray(fields) && fields.length ? fields : defaultComparisonFields
  const effectiveFields = rawFields.filter(key => typeof key === 'string' && key && !isInternalField(key))

  const enriched = safeRows.map(raw => {
    const insight = lookupInsight(raw, insightMaps)
    const coercedFields = {}
    for (const key of effectiveFields) {
      if (Object.hasOwn(raw, key)) {
        coercedFields[key] = safeComparableValue(raw[key])
      }
    }
    return {
      row: {
        ...raw,
        ...coercedFields,
        name: safeString(raw.name) || '未知导师',
        college: safeString(raw.college),
        professional_title: safeString(raw.professional_title) || safeString(raw.title) || safeString(insight?.title),
        title: safeString(raw.title),
        rating: raw.rating !== undefined ? safeNumber(raw.rating) : safeNumber(insight?.rating),
        green_flags: raw.green_flags != null ? (safeString(raw.green_flags) || null) : safeFlagText(insight, 'good'),
        red_flags: raw.red_flags != null ? (safeString(raw.red_flags) || null) : safeFlagText(insight, 'bad'),
        watch_flags: raw.watch_flags != null ? (safeString(raw.watch_flags) || null) : safeFlagText(insight, 'note'),
        actual_supervisor: raw.actual_supervisor != null
          ? (safeString(raw.actual_supervisor) || null)
          : (isPlainObject(insight?.supervisor) ? (safeString(insight.supervisor.name) || null) : null),
        can_supervise_doctoral: Boolean(raw.can_supervise_doctoral ?? insight?.doctoral ?? false),
        contact_status: showNotes ? (safeString(raw.contact_status) || null) : null,
        note: showNotes ? (safeString(raw.note) || null) : null,
      },
      insight,
    }
  })

  const dupNames = new Set()
  const seenNames = new Set()
  for (const item of enriched) {
    if (seenNames.has(item.row.name)) dupNames.add(item.row.name)
    seenNames.add(item.row.name)
  }

  const radarSeries = enriched
    .filter(item => isPlainObject(item.insight?.fingerprint))
    .slice(0, 4)
    .map((item, idx) => ({
      name: dupNames.has(item.row.name)
        ? `${item.row.name}（${shortCollegeName(item.row.college)}）`
        : item.row.name,
      fingerprint: item.insight.fingerprint,
      color: RADAR_COLORS[idx % RADAR_COLORS.length],
    }))

  const radar = radarSeries.length ? radarSvg(radarSeries, { size: 260, showLabels: true }) : null

  const winners = fingerprintAxes.map(axis => {
    const scored = enriched
      .map((item, index) => ({
        index,
        value: isPlainObject(item.insight?.fingerprint?.[axis.key]) ? safeNumber(item.insight.fingerprint[axis.key].value) : null,
      }))
      .filter(s => s.value != null)
    if (scored.length < 2) return null
    const best = Math.max(...scored.map(s => s.value))
    const top = scored.filter(s => s.value === best)
    if (top.length !== 1) return null
    const winRow = enriched[top[0].index].row
    const displayName = dupNames.has(winRow.name)
      ? `${winRow.name}（${shortCollegeName(winRow.college)}）`
      : winRow.name
    return {
      axis: axis.label,
      winner: displayName,
      winnerIndex: top[0].index,
      value: best,
    }
  }).filter(Boolean)

  const diffRows = enriched.map(({ row }) => {
    const obj = Object.create(null)
    for (const key of effectiveFields) {
      obj[key] = Object.hasOwn(row, key) ? safeComparableValue(row[key]) : null
    }
    return obj
  })
  const changed = differingComparisonFields(diffRows, effectiveFields)
  const colleges = [...new Set(enriched.flatMap(i => splitMentorColleges(i.row.college)))]
  const hasNotes = showNotes && enriched.some(i => i.row.contact_status || i.row.note)

  const matrixColumns = [
    { key: 'name', label: '导师', type: 'string' },
    { key: 'college', label: '学院', type: 'string' },
    ...effectiveFields.map(key => ({
      key,
      label: ownLookup(fieldLabels, key, key),
      type: ['rating', 'student_count', 'exam_count', 'recommended_count'].includes(key)
        ? 'number'
        : key === 'can_supervise_doctoral'
          ? 'boolean'
          : 'string',
    })),
    ...(winners.length ? [{ key: 'won_axes', label: '胜出维度', type: 'string' }] : []),
    ...(hasNotes ? [{ key: 'contact_status', label: '我的联系进度', type: 'string' }, { key: 'note', label: '我的备注', type: 'string' }] : []),
  ]

  const matrixRows = enriched.map(({ row }, idx) => ({
    ...row,
    won_axes: winners.filter(w => w.winnerIndex === idx).map(w => `${w.axis}(${w.value})`).join('、') || '—',
  }))

  const tables = [
    {
      sheetName: '对比矩阵',
      title: '导师核心维度对比矩阵',
      description: goal ? `比较目标：${goal} · 共 ${enriched.length} 位导师` : `共 ${enriched.length} 位导师 · ${effectiveFields.length} 项维度`,
      columns: matrixColumns,
      rows: matrixRows,
    },
  ]
  const fpSheet = buildFingerprintSheet(enriched)
  if (fpSheet) tables.push(fpSheet)

  const sections = []
  sections.push({
    heading: goal ? `对比概览 · ${goal}` : '对比概览',
    level: 2,
    radarSvg: radar,
    paragraphs: [
      `共对比 ${enriched.length} 位导师，覆盖 ${colleges.length} 个学院、${effectiveFields.length} 项比较维度。`,
      changed.length
        ? `存在明显差异的维度：${changed.map(k => ownLookup(fieldLabels, k, k)).join('、')}。`
        : '所选维度在当前对比导师间差异较小。',
    ],
    bullets: winners.map(w => `**${w.axis}**：${w.winner} 领先（${w.value} / 5）`),
  })

  for (const { row, insight } of enriched) {
    const badges = coerceFlagsArray(insight?.flags).filter(f => f.label).map(f => ({ label: f.label, tone: f.tone }))
    const mentorTitle = safeString(row.professional_title) || safeString(row.title)
    const kvPairs = effectiveFields
      .map(key => {
        if (!Object.hasOwn(row, key)) return null
        const rawVal = row[key]
        if (rawVal == null || rawVal === '') return null
        const val = typeof rawVal === 'boolean'
          ? (rawVal ? '是' : '否')
          : typeof rawVal === 'number'
            ? (Number.isFinite(rawVal) ? rawVal : null)
            : typeof rawVal === 'string'
              ? formatTableField(key, rawVal, mentorTitle)
              : (safeString(rawVal) || null)
        return val != null && val !== '' ? { label: ownLookup(fieldLabels, key, key), value: val } : null
      })
      .filter(Boolean)
    if (showNotes && row.contact_status) kvPairs.push({ label: '我的联系进度', value: row.contact_status })
    sections.push({
      heading: `${row.name}${row.college ? ` · ${row.college}` : ''}`,
      level: 3,
      badges,
      kvPairs,
      callout: showNotes && row.note
        ? { title: '我的备注', text: row.note, tone: 'note' }
        : row.actual_supervisor
          ? { title: '实际带教提示', text: `评价提及实际带教人为 ${row.actual_supervisor}`, tone: 'bad' }
          : null,
    })
  }

  if (conclusion || safeSnapshots.length) {
    sections.push({
      heading: '方案结论与历史记录',
      level: 2,
      callout: conclusion ? { title: '我的选择结论', text: conclusion, tone: 'good' } : null,
      bullets: safeSnapshots.map(s => {
        const createdRaw = typeof s.createdAt === 'string' || typeof s.createdAt === 'number' || s.createdAt instanceof Date
          ? s.createdAt
          : null
        const dt = createdRaw != null ? new Date(createdRaw) : null
        const dateStr = dt && !Number.isNaN(dt.getTime())
          ? dt.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
          : '—'
        const count = Array.isArray(s.rows) ? s.rows.length : (safeNumber(s.count) ?? 0)
        return `${safeString(s.name) || '未命名方案'} · ${dateStr} · ${count} 位导师`
      }),
    })
  }

  const charts = []
  if (enriched.length >= 2) {
    const collegeCounts = colleges.map(c => ({
      label: c,
      count: enriched.filter(i => splitMentorColleges(i.row.college).includes(c)).length,
    })).sort((a, b) => b.count - a.count)
    if (collegeCounts.length) {
      charts.push({ title: '学院分布', svg: distributionBarSvg('学院分布', collegeCounts) })
    }
    const ratings = [...new Set(enriched.map(i => i.row.rating).filter(v => v != null))]
      .sort((a, b) => b - a)
      .map(r => ({ label: `${r} 分`, count: enriched.filter(i => i.row.rating === r).length }))
    if (ratings.length) {
      charts.push({ title: '培养体验评分分布', svg: distributionBarSvg('培养体验评分分布', ratings) })
    }
  }

  const sources = dedupeSources([
    ...sanitizeObjectArray(extraSources),
    ...enriched.flatMap(i => sanitizeObjectArray(i.row.sources)),
  ])

  return normalizeExportDocument({
    title,
    subtitle: `${todayShanghai()} · 北极星 Polaris · ${enriched.length} 位导师对比`,
    kind: 'comparison',
    summaryCards: [
      { label: '对比导师', value: `${enriched.length} 位` },
      { label: '涉及学院', value: `${colleges.length} 个` },
      { label: '对比维度', value: `${effectiveFields.length} 项` },
      { label: '差异维度', value: `${changed.length} 项` },
      ...(goal ? [{ label: '比较目标', value: goal }] : []),
    ],
    filtersApplied: goal ? [`比较目标：${goal}`] : [],
    sections,
    tables,
    charts,
    sources,
  })
}

