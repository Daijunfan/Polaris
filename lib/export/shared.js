export function isPlainObject(val) {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val))
}

export function ownLookup(map, key, fallback = undefined) {
  return map && typeof key === 'string' && Object.hasOwn(map, key) ? map[key] : fallback
}

export function sanitizeObjectArray(val) {
  return Array.isArray(val) ? val.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []
}

export function safeString(value, fallback = '') {
  if (value == null) return fallback
  if (typeof value === 'string') return value
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint' ||
    typeof value === 'symbol'
  ) {
    return String(value)
  }
  try {
    return String(value)
  } catch {
    try {
      const keys = Object.keys(value)
      if (!keys.length) return fallback
      const seen = new WeakSet()
      const json = JSON.stringify(value, (_k, v) => {
        if (typeof v === 'bigint' || typeof v === 'symbol') return String(v)
        if (v && typeof v === 'object') {
          if (seen.has(v)) return '[Circular]'
          seen.add(v)
        }
        return v
      })
      return json && json !== '{}' ? json : fallback
    } catch {
      return fallback
    }
  }
}

export function safeNumber(value, fallback = null) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return fallback
    const num = Number(trimmed)
    return Number.isFinite(num) ? num : fallback
  }
  return fallback
}

export const PRIVATE_NOTE_KEYS = new Set(['note', 'personal_note', 'contact_status'])

export function stripPrivateNoteColumnsFromArtifact(artifact, includeNotes) {
  if (includeNotes !== false || !artifact || typeof artifact !== 'object') return artifact
  const columns = Array.isArray(artifact.columns)
    ? artifact.columns.filter(c => !PRIVATE_NOTE_KEYS.has(typeof c === 'string' ? c : c?.key))
    : artifact.columns
  const rows = Array.isArray(artifact.rows)
    ? artifact.rows.map(row => {
        if (!row || typeof row !== 'object') return row
        const clean = {}
        for (const [k, v] of Object.entries(row)) {
          if (!PRIVATE_NOTE_KEYS.has(k)) clean[k] = v
        }
        return clean
      })
    : artifact.rows
  return { ...artifact, columns, rows }
}

export function coerceFlagsArray(flags) {
  return sanitizeObjectArray(flags)
    .map(f => ({
      ...f,
      id: safeString(f.id),
      tone: safeString(f.tone) || 'note',
      label: safeString(f.label),
      scope: safeString(f.scope),
      conditional: Boolean(f.conditional),
      evidence: Array.isArray(f.evidence) ? f.evidence.map(e => safeString(e)).filter(Boolean) : [],
    }))
    .filter(f => f.label || f.id)
}
