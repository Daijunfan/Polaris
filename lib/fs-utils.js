import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])

export function defaultSleepSync(ms) {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

export function renameWithRetry(from, to, {
  renameSync = fs.renameSync,
  maxRetries = 5,
  baseDelayMs = 10,
  sleepSync = defaultSleepSync,
} = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      if (!TRANSIENT_RENAME_CODES.has(error?.code) || attempt >= maxRetries) {
        throw error
      }
      sleepSync(baseDelayMs * (2 ** attempt))
    }
  }
}

export async function renameWithRetryAsync(from, to, {
  rename = fs.promises.rename,
  maxRetries = 5,
  baseDelayMs = 10,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      if (!TRANSIENT_RENAME_CODES.has(error?.code) || attempt >= maxRetries) {
        throw error
      }
      await sleep(baseDelayMs * (2 ** attempt))
    }
  }
}

export function writeFileAtomicSync(target, body, { mode = 0o600, dirMode = 0o700, renameOptions } = {}) {
  const dir = path.dirname(target)
  fs.mkdirSync(dir, { recursive: true, mode: dirMode })
  const tmp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  try {
    const buf = Buffer.isBuffer(body)
      ? body
      : body instanceof Uint8Array
        ? Buffer.from(body)
        : Buffer.from(String(body ?? ''), 'utf8')
    fs.writeFileSync(tmp, buf, { mode })
    renameWithRetry(tmp, target, renameOptions)
  } catch (error) {
    try { fs.unlinkSync(tmp) } catch {}
    throw error
  }
}
