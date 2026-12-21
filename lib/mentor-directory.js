import { createHash } from 'node:crypto'
import { maskStudentName } from './fields.js'
import { mentorInsight, nameVariants } from './insights.js'
import { splitMentorColleges } from './mentor-filters.js'
import { cleanDirectionText, formatDisciplineText } from './presentation.js'
import { createMentorIndex } from './search.js'

const insightsCache = new WeakMap()

const coerceStr = (val, fallback = '') => {
  if (typeof val === 'string') return val
  if (val == null) return fallback
  try { return String(val) } catch { return fallback }
}
const coerceOptStr = val => {
  if (typeof val === 'string') return val
  if (val == null) return null
  try { return String(val) || null } catch { return null }
}
const coerceNum = val => {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val)
    return Number.isFinite(n) ? n : null
  }
  return null
}
const plainObjects = arr => (Array.isArray(arr) ? arr.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : [])

export function normalizeCollege(college, knownColleges = []) {
  const value = typeof college === 'string' ? college.trim() : ''
  if (!value) return ''
  const hit = knownColleges.find(name => value === name || value.startsWith(`${name}（`) || value.startsWith(`${name}(`))
  return hit || value
}

export const KNOWN_MENTOR_COLUMNS = new Set([
  'key', 'mentor_id', 'name', 'college', 'group', 'rating', 'professional_title', 'title',
  'personal_directions', 'directions', 'research_areas', 'management', 'internship', 'graduation',
  'stipend_text', 'stipend_monthly_min', 'stipend_monthly_max', 'can_supervise_doctoral', 'doctoral',
  'doctoral_evidence', 'student_count', 'exam_count', 'recommended_count', 'score_first_max',
  'score_first_mean', 'score_first_median', 'academic_summary', 'enrollment_signal', 'green_flags',
  'red_flags', 'watch_flags', 'actual_supervisor', 'research_evidence', 'training_evidence',
  'profile_evidence', 'mentor_note', 'review_text', 'group_context', 'source_ids', 'sources',
  'contact_status', 'note', 'status', 'matched_topics', 'topic_basis', 'topic_evidence',
  'candidate_id', 'email', 'homepage', 'biography', 'projects', 'achievements', 'admissions', 'group_lead',
])

export function isMentorSchemaTable(table) {
  const rows = Array.isArray(table?.rows) ? table.rows : []
  const cols = Array.isArray(table?.columns) ? table.columns.map(c => c.key) : Object.keys(rows[0] || {})
  if (!cols.length || cols.includes('student_name')) return false
  if (!(cols.includes('name') || cols.includes('mentor_id'))) return false
  if (!cols.every(k => KNOWN_MENTOR_COLUMNS.has(k))) return false
  return rows.length === 0 || rows.some(r => r && (r.name || r.mentor_id))
}

export function mentorKey(person) {
  if (person?.mentor_id) return person.mentor_id
  return `candidate-${createHash('sha256').update(`${person?.college || ''}:${person?.name || ''}`).digest('hex').slice(0, 12)}`
}

function matchesCollegeFilter(mentorCollege, filterColleges = []) {
  if (!filterColleges.length) return true
  const raw = String(mentorCollege || '').trim()
  const parts = splitMentorColleges(raw)
  return filterColleges.some(target => {
    const t = String(target || '').trim()
    if (!t) return false
    const tNorm = splitMentorColleges(t)[0] || t
    return raw === t || raw.includes(t) || parts.includes(tNorm)
  })
}

/**
 * Single canonical mentor selector resolver shared by HTTP export, workbench, and CLI.
 * Supports key/mentor_id, exact college:name, normalized college segments, and nameVariants homophones.
 */
export function resolveMentorSelector(selector, insightState, { colleges = [], allowAmbiguous = false, data = null } = {}) {
  const byKey = insightState?.byKey instanceof Map ? insightState.byKey : new Map()
  const mentors = insightState?.mentors && typeof insightState.mentors === 'object' ? insightState.mentors : {}
  const list = Array.isArray(insightState?.list) ? insightState.list : []
  const fallbackColleges = Array.isArray(colleges) ? colleges.filter(Boolean) : []

  let key = ''
  let name = ''
  let collegeList = fallbackColleges
  if (typeof selector === 'string') {
    const trimmed = selector.trim()
    if (!trimmed) return null
    if (byKey.has(trimmed)) return byKey.get(trimmed)
    name = trimmed
  } else if (selector && typeof selector === 'object') {
    key = typeof (selector.key ?? selector.mentor_id) === 'string' ? String(selector.key ?? selector.mentor_id).trim() : ''
    if (key && byKey.has(key)) return byKey.get(key)
    name = typeof (selector.name ?? selector.mentor_name) === 'string' ? String(selector.name ?? selector.mentor_name).trim() : ''
    const selCollege = typeof selector.college === 'string' ? selector.college.trim() : ''
    if (selCollege) collegeList = [selCollege]
  } else {
    return null
  }

  if (name && collegeList.length === 1 && Object.hasOwn(mentors, `${collegeList[0]}:${name}`)) {
    return mentors[`${collegeList[0]}:${name}`]
  }

  const pickUnique = (matches, labelName) => {
    if (matches.length === 1) return matches[0]
    if (matches.length > 1) {
      if (allowAmbiguous) return matches[0]
      const distinctColleges = [...new Set(matches.map(c => c.college).filter(Boolean))].join('、')
      throw new Error(`同名导师「${labelName}」在多个学院存在（${distinctColleges}），请同时指定学院或唯一标识 key`)
    }
    return null
  }

  if (name) {
    const exact = list.filter(m => m.name === name && matchesCollegeFilter(m.college, collegeList))
    const exactPick = pickUnique(exact, name)
    if (exactPick) return exactPick
    const variants = nameVariants(name)
    if (variants.length > 0) {
      const homophone = list.filter(m => variants.includes(m.name) && matchesCollegeFilter(m.college, collegeList))
      const homoPick = pickUnique(homophone, name)
      if (homoPick) return homoPick
    }
  }

  const rawMentors = Array.isArray(data?.mentors) ? data.mentors : []
  if (key) {
    const byId = rawMentors.find(m => m.mentor_id === key || mentorKey(m) === key)
    if (byId) return byId
  }
  if (name && rawMentors.length) {
    const exactRaw = rawMentors.filter(m => m.name === name && matchesCollegeFilter(m.college, collegeList))
    const rawPick = pickUnique(exactRaw, name)
    if (rawPick) return rawPick
    const variants = nameVariants(name)
    if (variants.length > 0) {
      const homoRaw = rawMentors.filter(m => variants.includes(m.name) && matchesCollegeFilter(m.college, collegeList))
      const homoRawPick = pickUnique(homoRaw, name)
      if (homoRawPick) return homoRawPick
    }
  }
  return null
}

/**
 * Single canonical mentor-directory enrichment builder shared by the HTTP API,
 * workbench, CLI, and all export builders. WeakMap-cached by raw dataset reference.
 */
export function buildInsights(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { mentors: {}, list: [], byKey: new Map(), count: 0 }
  }
  if (insightsCache.has(data)) {
    return insightsCache.get(data)
  }

  const rawMetadata = data.metadata && typeof data.metadata === 'object' && !Array.isArray(data.metadata) ? data.metadata : {}
  const knownColleges = Array.isArray(rawMetadata.colleges) ? rawMetadata.colleges.filter(c => typeof c === 'string' && c) : []

  // Standard loaded datasets can reuse createMentorIndex(data) directly without cloning.
  const isCleanDataset =
    Array.isArray(data.mentors) &&
    knownColleges.length > 0 &&
    data.mentors.every(m => m && typeof m === 'object' && !Array.isArray(m) && typeof m.name === 'string' && (m.college == null || typeof m.college === 'string')) &&
    (data.profiles == null || (Array.isArray(data.profiles) && data.profiles.every(p => p && typeof p === 'object' && !Array.isArray(p) && typeof p.name === 'string' && (p.admissions == null || typeof p.admissions === 'string') && (p.supervisor_type == null || typeof p.supervisor_type === 'string') && (p.biography == null || typeof p.biography === 'string')))) &&
    (data.exams == null || Array.isArray(data.exams))

  const normalizedData = isCleanDataset
    ? data
    : {
        ...data,
        mentors: plainObjects(data.mentors).map(m => ({
          ...m,
          name: coerceStr(m.name),
          college: coerceStr(m.college),
          group: coerceOptStr(m.group),
          mentor_id: coerceOptStr(m.mentor_id),
          personal_directions: coerceOptStr(m.personal_directions),
          directions: coerceOptStr(m.directions),
          mentor_note: coerceOptStr(m.mentor_note),
          review_text: coerceOptStr(m.review_text),
          group_context: coerceOptStr(m.group_context),
          management: coerceOptStr(m.management),
          internship: coerceOptStr(m.internship),
          graduation: coerceOptStr(m.graduation),
          stipend_text: coerceOptStr(m.stipend_text),
          professional_title: coerceOptStr(m.professional_title),
          research_areas: coerceOptStr(m.research_areas),
          academic_summary: coerceOptStr(m.academic_summary),
          enrollment_signal: coerceOptStr(m.enrollment_signal),
          doctoral_evidence: coerceOptStr(m.doctoral_evidence),
          profile_evidence: coerceOptStr(m.profile_evidence),
          research_evidence: coerceOptStr(m.research_evidence),
          rating: coerceNum(m.rating),
          student_count: coerceNum(m.student_count),
          exam_count: coerceNum(m.exam_count),
          recommended_count: coerceNum(m.recommended_count),
          stipend_monthly_min: coerceNum(m.stipend_monthly_min),
          stipend_monthly_max: coerceNum(m.stipend_monthly_max),
          score_first_max: coerceNum(m.score_first_max),
          score_first_mean: coerceNum(m.score_first_mean),
          source_ids: Array.isArray(m.source_ids) ? m.source_ids.map(s => coerceStr(s)).filter(Boolean) : [],
        })),
        profiles: plainObjects(data.profiles).map(p => ({
          ...p,
          name: coerceStr(p.name),
          college: coerceStr(p.college),
          mentor_id: coerceOptStr(p.mentor_id),
          supervisor_type: coerceStr(p.supervisor_type),
          admissions: coerceStr(p.admissions),
          biography: coerceStr(p.biography),
          projects: coerceStr(p.projects),
          achievements: coerceStr(p.achievements),
          team_description: coerceStr(p.team_description),
          research_areas: coerceOptStr(p.research_areas),
          professional_title: coerceOptStr(p.professional_title),
          source_type: coerceOptStr(p.source_type),
          doctoral_academic: coerceOptStr(p.doctoral_academic),
          doctoral_professional: coerceOptStr(p.doctoral_professional),
          contact_email: coerceOptStr(p.contact_email),
          url: coerceOptStr(p.url),
          source_ids: Array.isArray(p.source_ids) ? p.source_ids.map(s => coerceStr(s)).filter(Boolean) : [],
        })),
        exams: plainObjects(data.exams).map(e => ({
          ...e,
          mentor_id: coerceOptStr(e.mentor_id),
          rank_first: coerceNum(e.rank_first),
          score_first: coerceNum(e.score_first),
        })),
        metadata: { ...rawMetadata, colleges: knownColleges },
      }

  const rawMentors = normalizedData.mentors || []
  const rawProfiles = normalizedData.profiles || []
  const rawStudents = plainObjects(normalizedData.students)
  const names = [...new Set(rawMentors.map(m => m.name).filter(Boolean))]

  const pages = new Map()
  for (const page of rawProfiles) {
    const normCollege = normalizeCollege(page.college, knownColleges)
    for (const key of [page.mentor_id, `${normCollege}:${page.name}`, `${page.college}:${page.name}`].filter(Boolean)) {
      if (!pages.has(key) || page.source_type === '学校官网') {
        pages.set(key, page)
      }
    }
  }

  const studentsByMentor = new Map()
  for (const student of rawStudents) {
    if (!student.mentor_id || !student.student_name) continue
    const masked = maskStudentName(student.student_name)
    if (!masked) continue
    let list = studentsByMentor.get(student.mentor_id)
    if (!list) {
      list = []
      studentsByMentor.set(student.mentor_id, list)
    }
    list.push(masked)
  }

  const index = createMentorIndex(normalizedData)
  const mentors = {}
  const list = []
  const byKey = new Map()

  for (const row of index.rows) {
    const insight = index.insightsByRow?.get(row) || mentorInsight(row, names)
    const page = pages.get(row.mentor_id) || pages.get(`${row.college}:${row.name}`)
    const doctoralPrograms =
      [
        page?.doctoral_academic && `学博：${page.doctoral_academic}`,
        page?.doctoral_professional && `专博：${page.doctoral_professional}`,
      ]
        .filter(Boolean)
        .join(' · ') || null
    const studentNames = row.mentor_id ? studentsByMentor.get(row.mentor_id) || null : null
    const key = mentorKey(row)

    const entry = {
      key,
      mentor_id: row.mentor_id || null,
      name: row.name,
      college: row.college,
      group: row.group || null,
      rating: row.rating ?? null,
      doctoral: Boolean(row.can_supervise_doctoral),
      can_supervise_doctoral: Boolean(row.can_supervise_doctoral),
      doctoralPrograms: doctoralPrograms ? formatDisciplineText(doctoralPrograms) : null,
      doctoral_evidence: row.doctoral_evidence ? formatDisciplineText(row.doctoral_evidence) : null,
      title: page?.professional_title || row.professional_title || null,
      professional_title: page?.professional_title || row.professional_title || null,
      email: page?.contact_email || null,
      homepage: page?.source_type === '学校官网' ? page.url : null,
      directions: cleanDirectionText(row.personal_directions || page?.research_areas || row.research_areas || row.directions) || null,
      personal_directions: cleanDirectionText(row.personal_directions) || null,
      research_areas: cleanDirectionText(page?.research_areas || row.research_areas) || null,
      academicSummary: row.academic_summary || null,
      enrollmentSignal: row.enrollment_signal || null,
      biography: page?.biography?.slice(0, 480) || null,
      projects: page?.projects?.slice(0, 520) || null,
      achievements: page?.achievements?.slice(0, 520) || null,
      admissions: page?.admissions ? formatDisciplineText(page.admissions).slice(0, 260) : null,
      management: row.management ?? null,
      internship: row.internship ?? null,
      graduation: row.graduation ?? null,
      stipend_text: row.stipend_text ?? null,
      stipend_monthly_min: row.stipend_monthly_min ?? null,
      stipend_monthly_max: row.stipend_monthly_max ?? null,
      scoreFirstMax: row.score_first_max ?? null,
      score_first_max: row.score_first_max ?? null,
      score_first_mean: row.score_first_mean ?? null,
      students: row.student_count ?? null,
      student_count: row.student_count ?? null,
      exam: row.exam_count ?? null,
      exam_count: row.exam_count ?? null,
      recommended: row.recommended_count ?? null,
      recommended_count: row.recommended_count ?? null,
      research_evidence: row.research_evidence ? formatDisciplineText(row.research_evidence) : null,
      training_evidence: row.training_evidence ?? null,
      profile_evidence: row.profile_evidence ? formatDisciplineText(row.profile_evidence) : null,
      green_flags: row.green_flags ?? null,
      red_flags: row.red_flags ?? null,
      watch_flags: row.watch_flags ?? null,
      actual_supervisor: row.actual_supervisor ?? null,
      source_ids: row.source_ids || [],
      ...(studentNames?.length ? { studentNames } : {}),
      ...insight,
    }
    mentors[`${row.college}:${row.name}`] = entry
    list.push(entry)
    byKey.set(key, entry)
  }

  const state = { mentors, list, byKey, count: list.length }
  insightsCache.set(data, state)
  return state
}
