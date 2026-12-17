import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import { publicMessages } from '../lib/presentation.js'
import { defaultSleepSync, renameWithRetry, writeFileAtomicSync } from '../lib/fs-utils.js'

export { defaultSleepSync, renameWithRetry }

const MAX_STORED_TABLES_PER_CHAT = 24
const MAX_LEDGER_ENTRIES = 1500
const MAX_CACHED_CHATS = 64
const LOCK_CREATION_GRACE_MS = 1500
const RECOVER_LOCK_STALE_MS = 5000
const MAX_SEARCH_TEXT_CHARS = 2400
const inProcessLocks = new Map()

// Keep the storage identity stable so product renames preserve saved connections and chats.
export function defaultDataDir() {
  if (process.env.MENTOR_DATA_DIR) return process.env.MENTOR_DATA_DIR
  if (process.platform === 'win32') return path.join(process.env.APPDATA || os.homedir(), 'MentorLens')
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'MentorLens')
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'mentor-lens')
}

export function dataDirHash(dir = defaultDataDir()) {
  return createHash('sha256').update(path.resolve(dir)).digest('hex').slice(0, 16)
}

export const emptyUsage = () => ({ inputTokens: 0, outputTokens: 0, totalTokens: 0, cachedTokens: 0, requests: 0, unreportedRequests: 0 })
export function addUsage(total, usage) {
  for (const key of Object.keys(emptyUsage())) total[key] += usage[key] || 0
  return total
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function pruneChatTables(tables) {
  if (!tables || typeof tables !== 'object') return {}
  const keys = Object.keys(tables)
  if (keys.length <= MAX_STORED_TABLES_PER_CHAT) return tables
  const keep = keys.slice(-MAX_STORED_TABLES_PER_CHAT)
  const pruned = {}
  for (const k of keep) pruned[k] = tables[k]
  return pruned
}

function stripRuntimeTransient(chat) {
  if (!chat?.messages?.length) return chat
  let touched = false
  const messages = chat.messages.map(m => {
    if (!m?.artifacts?.some(a => a && '_streamLimit' in a)) return m
    touched = true
    return {
      ...m,
      artifacts: m.artifacts.map(a => {
        if (!a || !('_streamLimit' in a)) return a
        const { _streamLimit, ...clean } = a
        return clean
      }),
    }
  })
  return touched ? { ...chat, messages } : chat
}

function buildSearchText(chat) {
  const parts = [chat.title || '']
  let total = parts[0].length
  for (const m of chat.messages || []) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue
    if (m.content) {
      const snippet = String(m.content).slice(0, MAX_SEARCH_TEXT_CHARS - total)
      parts.push(snippet)
      total += snippet.length + 1
      if (total >= MAX_SEARCH_TEXT_CHARS) break
    }
    for (const a of m.artifacts || []) {
      for (const col of a.columns || []) {
        if (col.label) {
          parts.push(col.label)
          total += col.label.length + 1
          if (total >= MAX_SEARCH_TEXT_CHARS) break
        }
      }
      if (total >= MAX_SEARCH_TEXT_CHARS) break
      for (const row of (a.rows || []).slice(0, 24)) {
        for (const val of Object.values(row || {})) {
          if (val != null && val !== '') {
            const s = String(val)
            parts.push(s)
            total += s.length + 1
            if (total >= MAX_SEARCH_TEXT_CHARS) break
          }
        }
        if (total >= MAX_SEARCH_TEXT_CHARS) break
      }
      if (total >= MAX_SEARCH_TEXT_CHARS) break
    }
    if (total >= MAX_SEARCH_TEXT_CHARS) break
  }
  return parts.join(' ').toLocaleLowerCase().slice(0, MAX_SEARCH_TEXT_CHARS)
}

function chatIndexEntry(chat) {
  const last = chat.messages?.at(-1)
  return {
    id: chat.id,
    title: chat.title,
    ...(chat.pinned ? { pinned: true } : {}),
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
    ...(chat.deletedAt ? { deletedAt: chat.deletedAt } : {}),
    messageCount: chat.messages?.length || 0,
    usage: chat.usage || emptyUsage(),
    hasRunning: Boolean(last?.status === 'running'),
  }
}

function makeLockError(owner) {
  const pidText = owner?.pid ? `PID ${owner.pid}` : '另一实例'
  const addrText = owner?.address ? `，${owner.address}` : ''
  const err = new Error(`数据目录已被另一个北极星服务进程占用（${pidText}${addrText}）`)
  err.code = 'DATA_DIR_LOCKED'
  err.owner = owner || null
  return err
}

function createExclusiveFile(targetPath, payload, suffix) {
  const tmpPath = `${targetPath}.${process.pid}.${suffix}.tmp`
  try {
    fs.writeFileSync(tmpPath, payload, { mode: 0o600 })
    try {
      fs.linkSync(tmpPath, targetPath)
      return true
    } catch (linkErr) {
      if (linkErr?.code === 'EEXIST') return false
      const fd = fs.openSync(targetPath, 'wx', 0o600)
      try {
        fs.writeFileSync(fd, payload, 'utf8')
      } finally {
        fs.closeSync(fd)
      }
      return true
    }
  } catch (error) {
    if (error?.code === 'EEXIST') return false
    throw error
  } finally {
    try { fs.unlinkSync(tmpPath) } catch {}
  }
}

export function createStore(dir = defaultDataDir(), options = {}) {
  const resolvedDir = path.resolve(dir)
  fs.mkdirSync(resolvedDir, { recursive: true, mode: 0o700 })
  const chatsDir = path.join(resolvedDir, 'chats')
  const lockPath = path.join(resolvedDir, 'polaris.lock')
  const recoverLockPath = path.join(resolvedDir, 'polaris.lock.recover')
  const ownerId = randomUUID()
  let lockHeld = false

  function readJson(filePath, name, fallback) {
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''))
    } catch (error) {
      if (error.code === 'ENOENT') return fallback
      const wrapped = new Error(`无法读取本地 ${name} 数据：${error.message}`)
      wrapped.code = error.code
      wrapped.isSyntaxError = error instanceof SyntaxError
      wrapped.cause = error
      throw wrapped
    }
  }

  function read(name, fallback) {
    return readJson(path.join(resolvedDir, `${name}.json`), name, fallback)
  }

  function writeJson(filePath, value, { compact = false } = {}) {
    const payload = compact ? JSON.stringify(value) : JSON.stringify(value, null, 2)
    writeFileAtomicSync(filePath, payload, { mode: 0o600, dirMode: 0o700, renameOptions: options })
  }

  function write(name, value) {
    writeJson(path.join(resolvedDir, `${name}.json`), value)
  }

  function readLockState(file = lockPath) {
    let stat = null
    let existing = null
    let ioError = null
    let parseError = null
    try {
      stat = fs.statSync(file)
    } catch (error) {
      if (error?.code !== 'ENOENT') ioError = error
      return { stat: null, existing: null, ioError, parseError }
    }
    try {
      const raw = fs.readFileSync(file, 'utf8')
      try {
        existing = JSON.parse(raw)
      } catch (err) {
        parseError = err
      }
    } catch (error) {
      if (error?.code === 'ENOENT') return { stat: null, existing: null, ioError: null, parseError: null }
      ioError = error
    }
    return { stat, existing, ioError, parseError }
  }

  function ownsRecoverLock() {
    try {
      const current = JSON.parse(fs.readFileSync(recoverLockPath, 'utf8'))
      return current?.ownerId === ownerId
    } catch {
      return false
    }
  }

  function tryRecoverStaleLock(expectedOwnerId, expectedPid) {
    // Serialize stale-lock recovery through an exclusive recovery lock so two processes
    // cannot both decide a stale lock is dead and unlink each other's fresh lock.
    const recoverPayload = JSON.stringify({ pid: process.pid, ownerId, at: Date.now() })
    let acquiredRecover = createExclusiveFile(recoverLockPath, recoverPayload, `rec-${ownerId.slice(0, 8)}`)
    if (!acquiredRecover) {
      const rState = readLockState(recoverLockPath)
      // Never reclaim a recovery lock on transient I/O errors or while its owner PID is alive.
      if (!rState.ioError && rState.stat) {
        const rBody = rState.existing
        const recoverAlive = Boolean(rBody?.pid && isPidAlive(rBody.pid))
        const recoverDead = Boolean(rBody?.pid && !recoverAlive)
        const recoverCorruptStale = !rBody?.pid && Date.now() - rState.stat.mtimeMs > RECOVER_LOCK_STALE_MS
        if (!recoverAlive && (recoverDead || recoverCorruptStale)) {
          try { fs.unlinkSync(recoverLockPath) } catch {}
          acquiredRecover = createExclusiveFile(recoverLockPath, recoverPayload, `rec2-${ownerId.slice(0, 8)}`)
        }
      }
    }
    if (!acquiredRecover) {
      defaultSleepSync(30)
      return false
    }
    try {
      const { stat, existing, ioError } = readLockState(lockPath)
      // Unresolved transient I/O read failure (e.g. EBUSY/EACCES): never unlink or steal the lock.
      if (ioError) return false
      if (!stat) return true
      if (existing?.ownerId === ownerId) return false
      if (existing?.pid && isPidAlive(existing.pid)) {
        throw makeLockError(existing)
      }
      if (!existing && Date.now() - stat.mtimeMs < LOCK_CREATION_GRACE_MS) {
        return false
      }
      // Re-verify the lock has not been replaced by another live writer while we waited.
      if (expectedOwnerId && existing?.ownerId && existing.ownerId !== expectedOwnerId) {
        return false
      }
      if (expectedPid && existing?.pid && existing.pid !== expectedPid) {
        return false
      }
      // Re-verify we still own the recovery lock immediately before unlinking main lock.
      if (!ownsRecoverLock()) return false
      try { fs.unlinkSync(lockPath) } catch {}
      return true
    } finally {
      if (ownsRecoverLock()) {
        try { fs.unlinkSync(recoverLockPath) } catch {}
      }
    }
  }

  function acquireLock(info = {}) {
    if (lockHeld) return true
    const inProcOwner = inProcessLocks.get(resolvedDir)
    if (inProcOwner && inProcOwner.ownerId !== ownerId) {
      throw makeLockError(inProcOwner)
    }

    const record = { pid: process.pid, ownerId, startedAt: new Date().toISOString(), ...info }
    const payload = JSON.stringify(record)

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const linked = createExclusiveFile(lockPath, payload, `${ownerId.slice(0, 8)}-${attempt}`)
      if (linked) {
        lockHeld = true
        inProcessLocks.set(resolvedDir, record)
        return true
      }

      const { stat, existing, ioError } = readLockState(lockPath)
      if (ioError) {
        // Transient lock-read failure (EBUSY/EACCES): treat ownership as unresolved and wait instead of stealing.
        defaultSleepSync(30)
        continue
      }
      if (existing?.ownerId === ownerId) {
        lockHeld = true
        inProcessLocks.set(resolvedDir, existing)
        return true
      }
      if (existing?.pid && isPidAlive(existing.pid)) {
        throw makeLockError(existing)
      }
      if (!existing && stat && Date.now() - stat.mtimeMs < LOCK_CREATION_GRACE_MS) {
        defaultSleepSync(30)
        continue
      }
      tryRecoverStaleLock(existing?.ownerId || null, existing?.pid || null)
    }

    const { existing } = readLockState(lockPath)
    throw makeLockError(existing)
  }

  function updateLock(info = {}) {
    if (!lockHeld) return
    try {
      const existing = readJson(lockPath, 'lock', null)
      if (existing && existing.ownerId && existing.ownerId !== ownerId) return
      const next = { ...(existing || {}), pid: process.pid, ownerId, ...info }
      writeJson(lockPath, next, { compact: true })
      inProcessLocks.set(resolvedDir, next)
    } catch {}
  }

  function releaseLock() {
    if (!lockHeld) return
    lockHeld = false
    if (inProcessLocks.get(resolvedDir)?.ownerId === ownerId) {
      inProcessLocks.delete(resolvedDir)
    }
    try {
      const existing = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
      if (existing?.ownerId === ownerId) fs.unlinkSync(lockPath)
    } catch {}
  }

  // Acquire exclusive ownership BEFORE loading mutable state if requested (e.g. startServer).
  if (options.lock) {
    acquireLock(typeof options.lock === 'object' ? options.lock : {})
  }

  const indexFile = path.join(resolvedDir, 'chats-index.json')
  const searchFile = path.join(resolvedDir, 'chats-search.json')
  const searchJournalFile = path.join(resolvedDir, 'chats-search.ndjson')
  const legacyFile = path.join(resolvedDir, 'chats.json')
  const indexMap = new Map()
  const persistedIndexMap = new Map()
  const loadedChats = new Map()
  const dirtyChatIds = new Set()
  const pinnedChatIds = new Set()
  const pendingSearchUpdates = new Map()
  let searchCache = null
  let searchDirty = false
  let searchJournalLines = 0
  let searchAppendCount = 0
  let indexDirty = false
  let legacyFallbackMap = null

  function isProtectedFromEviction(id, currentId) {
    if (id === currentId || dirtyChatIds.has(id) || pinnedChatIds.has(id)) return true
    const cached = loadedChats.get(id)
    return Boolean(cached?.messages?.at(-1)?.status === 'running')
  }

  function touchCache(chat) {
    if (!chat?.id) return
    loadedChats.delete(chat.id)
    loadedChats.set(chat.id, chat)
    if (loadedChats.size <= MAX_CACHED_CHATS) return
    for (const key of loadedChats.keys()) {
      if (loadedChats.size <= MAX_CACHED_CHATS) break
      if (isProtectedFromEviction(key, chat.id)) continue
      loadedChats.delete(key)
    }
  }

  function ensureSearchCache() {
    if (searchCache !== null) return searchCache
    searchCache = new Map()
    try {
      const stored = readJson(searchFile, 'chats-search', null)
      if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
        for (const [k, v] of Object.entries(stored)) {
          if (typeof v === 'string') searchCache.set(k, v)
        }
      }
    } catch {}
    try {
      if (fs.existsSync(searchJournalFile)) {
        const raw = fs.readFileSync(searchJournalFile, 'utf8')
        let count = 0
        for (const line of raw.split('\n')) {
          if (!line.trim()) continue
          count += 1
          try {
            const entry = JSON.parse(line)
            if (entry && typeof entry.id === 'string') {
              if (typeof entry.t === 'string') searchCache.set(entry.id, entry.t)
              else searchCache.delete(entry.id)
            }
          } catch {}
        }
        searchJournalLines = count
      }
    } catch {}
    for (const [k, v] of pendingSearchUpdates) {
      if (v == null) searchCache.delete(k)
      else searchCache.set(k, v)
    }
    return searchCache
  }

  function recordSearchEntry(chat) {
    const snippet = buildSearchText(chat)
    pendingSearchUpdates.set(chat.id, snippet)
    if (searchCache !== null) searchCache.set(chat.id, snippet)
    searchDirty = true
  }

  function compactSearchJournalIfNeeded({ forceCheck = false } = {}) {
    if (!forceCheck && searchAppendCount < 25) return
    searchAppendCount = 0
    try {
      const stat = fs.statSync(searchJournalFile)
      const maxBytes = Math.max(512 * 1024, indexMap.size * 6144)
      if (stat.size <= maxBytes && searchJournalLines <= Math.max(400, indexMap.size * 3)) return
      const map = ensureSearchCache()
      const obj = {}
      for (const [k, v] of map) {
        if (indexMap.has(k)) obj[k] = v
      }
      writeJson(searchFile, obj, { compact: true })
      fs.writeFileSync(searchJournalFile, '', { encoding: 'utf8', mode: 0o600 })
      searchJournalLines = 0
    } catch {}
  }

  function persistSearchNow() {
    if (!searchDirty || !pendingSearchUpdates.size) {
      searchDirty = false
      return
    }
    // O(1) incremental append to NDJSON journal — never reads/rewrites full search history on saves.
    fs.mkdirSync(resolvedDir, { recursive: true, mode: 0o700 })
    const lines = []
    for (const [id, text] of pendingSearchUpdates) {
      lines.push(JSON.stringify({ id, t: text }))
    }
    fs.appendFileSync(searchJournalFile, `${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 })
    searchJournalLines += lines.length
    searchAppendCount += lines.length
    pendingSearchUpdates.clear()
    searchDirty = false
    compactSearchJournalIfNeeded()
  }

  function getLegacyFallback(id) {
    if (legacyFallbackMap === null) {
      legacyFallbackMap = new Map()
      if (fs.existsSync(legacyFile)) {
        try {
          const legacy = readJson(legacyFile, 'chats', [])
          for (const item of Array.isArray(legacy) ? legacy : []) {
            if (item?.id) legacyFallbackMap.set(item.id, item)
          }
        } catch {}
      }
    }
    return legacyFallbackMap.get(id) || null
  }

  function persistIndexNow() {
    // Only serialize entries whose chat files have already been durably written to disk.
    writeJson(indexFile, [...persistedIndexMap.values()], { compact: true })
    indexDirty = false
  }

  function writeSingleChatFile(chat, precomputedEntry = null) {
    chat.tables = pruneChatTables(chat.tables)
    fs.mkdirSync(chatsDir, { recursive: true, mode: 0o700 })
    writeJson(path.join(chatsDir, `${chat.id}.json`), stripRuntimeTransient(chat), { compact: true })
    const entry = precomputedEntry || chatIndexEntry(chat)
    indexMap.set(chat.id, entry)
    persistedIndexMap.set(chat.id, entry)
    indexDirty = true
  }

  // Initialize chat index: migrate legacy chats.json atomically (every chat written before index).
  if (fs.existsSync(indexFile)) {
    const index = readJson(indexFile, 'chats-index', [])
    let migratedSearchFromIndex = false
    for (const meta of Array.isArray(index) ? index : []) {
      if (!meta?.id || !/^[\w-]+$/.test(meta.id)) continue
      if (typeof meta.searchText === 'string') {
        pendingSearchUpdates.set(meta.id, meta.searchText.slice(0, MAX_SEARCH_TEXT_CHARS))
        searchDirty = true
        migratedSearchFromIndex = true
        const { searchText, ...compactMeta } = meta
        indexMap.set(meta.id, compactMeta)
        persistedIndexMap.set(meta.id, compactMeta)
      } else {
        indexMap.set(meta.id, meta)
        persistedIndexMap.set(meta.id, meta)
      }
    }
    if (migratedSearchFromIndex) indexDirty = true
  } else if (fs.existsSync(legacyFile)) {
    const legacy = readJson(legacyFile, 'chats', [])
    const list = Array.isArray(legacy) ? legacy.filter(c => c?.id && /^[\w-]+$/.test(c.id)) : []
    if (list.length) {
      fs.mkdirSync(chatsDir, { recursive: true, mode: 0o700 })
      for (const chat of list) {
        writeSingleChatFile(chat)
        recordSearchEntry(chat)
        touchCache(chat)
      }
      persistIndexNow()
      try { persistSearchNow() } catch {}
    }
  }

  // Load usage ledger (supports both legacy array and compacted { archivedTotals, entries } object).
  const rawUsage = read('usage', [])
  let archivedUsageTotals = emptyUsage()
  let ledger = []
  if (Array.isArray(rawUsage)) {
    ledger = rawUsage
  } else if (rawUsage && typeof rawUsage === 'object') {
    archivedUsageTotals = addUsage(emptyUsage(), rawUsage.archivedTotals || {})
    ledger = Array.isArray(rawUsage.entries) ? rawUsage.entries : []
  }

  function persistUsageNow() {
    if (ledger.length > MAX_LEDGER_ENTRIES) {
      const overflow = ledger.splice(0, ledger.length - MAX_LEDGER_ENTRIES)
      for (const item of overflow) addUsage(archivedUsageTotals, item)
    }
    writeJson(
      path.join(resolvedDir, 'usage.json'),
      { archivedTotals: archivedUsageTotals, entries: ledger },
      { compact: true },
    )
  }

  function loadChatById(id) {
    if (!id || !/^[\w-]+$/.test(id) || !indexMap.has(id)) return null
    if (loadedChats.has(id)) {
      const hit = loadedChats.get(id)
      touchCache(hit)
      return hit
    }
    let chat = readJson(path.join(chatsDir, `${id}.json`), `chats/${id}`, null)
    if (!chat) {
      // Transparent recovery if an older partially-migrated store left data only in legacy chats.json.
      chat = getLegacyFallback(id)
      if (chat) {
        try { writeSingleChatFile(chat) } catch {}
      }
    }
    if (!chat) return null
    touchCache(chat)
    return chat
  }

  let usageDirty = false
  let flushTimer = null
  let lastPersistError = null

  function flush({ throwOnError = true } = {}) {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    try {
      if (dirtyChatIds.size) {
        const pendingIds = [...dirtyChatIds]
        for (const id of pendingIds) {
          const chat = loadedChats.get(id)
          if (!chat) {
            dirtyChatIds.delete(id)
            continue
          }
          const entry = chatIndexEntry(chat)
          writeSingleChatFile(chat, entry)
          dirtyChatIds.delete(id)
          recordSearchEntry(chat)
        }
      }
      if (indexDirty) {
        persistIndexNow()
      }
      if (usageDirty) {
        persistUsageNow()
        usageDirty = false
      }
      lastPersistError = null
    } catch (error) {
      lastPersistError = error
      if (throwOnError) throw error
      console.error('[Polaris store] 后台持久化失败（将在下次保存重试）：', error.message)
    }
    // Search sidecar is rebuildable; persist incrementally without jeopardizing authoritative chat saves.
    if (searchDirty) {
      try {
        persistSearchNow()
      } catch (error) {
        console.error('[Polaris store] 搜索索引增量写入失败（可自动重建）：', error.message)
      }
    }
  }

  function scheduleFlush() {
    if (flushTimer) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      flush({ throwOnError: false })
    }, 180)
    flushTimer.unref?.()
  }

  const publicContext = chat => ({
    compactions: chat.context?.compactions || 0,
    inputTokens: chat.context?.inputTokens || 0,
    estimatedTokens: chat.context?.estimatedTokens || 0,
  })

  const publicChat = chat => ({
    id: chat.id,
    title: chat.title,
    pinned: Boolean(chat.pinned),
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
    messages: publicMessages(chat.messages),
    usage: chat.usage,
    context: publicContext(chat),
  })

  compactSearchJournalIfNeeded({ forceCheck: true })

  return {
    dir: resolvedDir,
    dirHash: dataDirHash(resolvedDir),
    read,
    write,
    flush,
    lastError: () => lastPersistError,
    acquireLock,
    updateLock,
    releaseLock,
    pin: id => { if (id) pinnedChatIds.add(id) },
    unpin: id => { if (id) pinnedChatIds.delete(id) },
    markCorrupt(id, reason = '') {
      const meta = indexMap.get(id)
      if (!meta) return
      const nextMeta = { ...meta, hasRunning: false, corrupt: true, ...(reason ? { corruptReason: String(reason).slice(0, 200) } : {}) }
      indexMap.set(id, nextMeta)
      persistedIndexMap.set(id, nextMeta)
      indexDirty = true
      try { persistIndexNow() } catch (error) { lastPersistError = error }
    },
    list: ({ deleted = false, query = '', onlyRunning = false } = {}) => {
      const needle = query.trim().toLocaleLowerCase()
      const sMap = needle ? ensureSearchCache() : null
      return [...indexMap.values()]
        .filter(c => !c.corrupt)
        .filter(c => Boolean(c.deletedAt) === deleted)
        .filter(c => !onlyRunning || Boolean(c.hasRunning))
        .filter(c => {
          if (!needle) return true
          if ((c.title || '').toLocaleLowerCase().includes(needle)) return true
          if (sMap?.has(c.id)) return sMap.get(c.id).includes(needle)
          try {
            const full = loadChatById(c.id)
            if (!full) return false
            const text = buildSearchText(full)
            sMap?.set(c.id, text)
            pendingSearchUpdates.set(c.id, text)
            searchDirty = true
            scheduleFlush()
            return text.includes(needle)
          } catch {
            return false
          }
        })
        .toSorted((a, b) => {
          if (!deleted && Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
          return (deleted ? b.deletedAt : b.updatedAt).localeCompare(deleted ? a.deletedAt : a.updatedAt)
        })
        .map(c => ({
          id: c.id,
          title: c.title,
          pinned: Boolean(c.pinned),
          updatedAt: c.updatedAt,
          deletedAt: c.deletedAt,
          messageCount: c.messageCount ?? 0,
          usage: c.usage || emptyUsage(),
        }))
    },
    create() {
      const now = new Date().toISOString()
      const chat = {
        id: randomUUID(),
        title: '新的选导师对话',
        createdAt: now,
        updatedAt: now,
        messages: [],
        modelMessages: [],
        tables: {},
        usage: emptyUsage(),
      }
      const entry = chatIndexEntry(chat)
      touchCache(chat)
      writeSingleChatFile(chat, entry)
      recordSearchEntry(chat)
      persistIndexNow()
      scheduleFlush()
      return publicChat(chat)
    },
    get(id) {
      const meta = indexMap.get(id)
      if (!meta || meta.deletedAt || meta.corrupt) return undefined
      return loadChatById(id) || undefined
    },
    publicChat,
    publicContext,
    save(chat, { defer = false } = {}) {
      chat.updatedAt = new Date().toISOString()
      const entry = chatIndexEntry(chat)
      touchCache(chat)
      // Always register dirty BEFORE disk I/O so failed writes stay retryable and disk index never outruns the chat file.
      dirtyChatIds.add(chat.id)
      if (defer) {
        indexMap.set(chat.id, entry)
        scheduleFlush()
      } else {
        let chatFileCommitted = false
        try {
          writeSingleChatFile(chat, entry)
          chatFileCommitted = true
          dirtyChatIds.delete(chat.id)
          recordSearchEntry(chat)
          persistIndexNow()
          lastPersistError = null
          scheduleFlush()
        } catch (error) {
          if (chatFileCommitted) {
            error.chatFileCommitted = true
            indexDirty = true
            scheduleFlush()
          }
          lastPersistError = error
          throw error
        }
      }
    },
    remove(id) {
      const chat = this.get(id)
      if (!chat) return false
      const nextChat = { ...chat, deletedAt: new Date().toISOString() }
      const entry = chatIndexEntry(nextChat)
      let chatFileCommitted = false
      try {
        writeSingleChatFile(nextChat, entry)
        chatFileCommitted = true
        touchCache(nextChat)
        dirtyChatIds.delete(nextChat.id)
        persistIndexNow()
        lastPersistError = null
        return true
      } catch (error) {
        if (chatFileCommitted) {
          error.chatFileCommitted = true
          indexDirty = true
          scheduleFlush()
        }
        lastPersistError = error
        throw error
      }
    },
    restore(id) {
      const meta = indexMap.get(id)
      if (!meta || !meta.deletedAt) return null
      const chat = loadChatById(id)
      if (!chat) return null
      const { deletedAt: _removed, ...rest } = chat
      const nextChat = { ...rest, updatedAt: new Date().toISOString() }
      const entry = chatIndexEntry(nextChat)
      let chatFileCommitted = false
      try {
        writeSingleChatFile(nextChat, entry)
        chatFileCommitted = true
        touchCache(nextChat)
        dirtyChatIds.delete(nextChat.id)
        persistIndexNow()
        lastPersistError = null
        return publicChat(nextChat)
      } catch (error) {
        if (chatFileCommitted) {
          error.chatFileCommitted = true
          indexDirty = true
          scheduleFlush()
        }
        lastPersistError = error
        throw error
      }
    },
    purge(id) {
      if (!id || !/^[\w-]+$/.test(id)) return false
      const meta = indexMap.get(id)
      if (!meta || !meta.deletedAt) return false
      try { fs.rmSync(path.join(chatsDir, `${id}.json`), { force: true }) } catch {}
      indexMap.delete(id)
      persistedIndexMap.delete(id)
      loadedChats.delete(id)
      dirtyChatIds.delete(id)
      pendingSearchUpdates.set(id, null)
      if (searchCache !== null) searchCache.delete(id)
      indexDirty = true
      searchDirty = true
      persistIndexNow()
      scheduleFlush()
      return true
    },
    emptyTrash() {
      const trashedIds = [...indexMap.values()].filter(c => Boolean(c.deletedAt)).map(c => c.id)
      if (!trashedIds.length) return 0
      for (const id of trashedIds) {
        try { fs.rmSync(path.join(chatsDir, `${id}.json`), { force: true }) } catch {}
        indexMap.delete(id)
        persistedIndexMap.delete(id)
        loadedChats.delete(id)
        dirtyChatIds.delete(id)
        pendingSearchUpdates.set(id, null)
        if (searchCache !== null) searchCache.delete(id)
      }
      indexDirty = true
      searchDirty = true
      persistIndexNow()
      scheduleFlush()
      return trashedIds.length
    },
    recordUsage(chat, usage, model, durationMs, purpose, meta = {}) {
      addUsage(chat.usage, usage)
      const entry = {
        id: randomUUID(),
        at: new Date().toISOString(),
        chatId: chat.id,
        chatTitle: chat.title,
        model,
        purpose,
        durationMs,
        ...meta,
        ...usage,
      }
      ledger.push(entry)
      usageDirty = true
      scheduleFlush()
      return entry
    },
    usage() {
      const total = addUsage(emptyUsage(), archivedUsageTotals)
      const byModel = {}
      for (const entry of ledger) {
        addUsage(total, entry)
        byModel[entry.model] = addUsage(byModel[entry.model] || emptyUsage(), entry)
      }
      return { ...total, byModel, recent: ledger.slice(-20).reverse(), entries: ledger.length }
    },
  }
}
