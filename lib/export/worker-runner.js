import { Worker } from 'node:worker_threads'

const workerUrl = new URL('./worker.mjs', import.meta.url)

// Only treat worker bootstrap / module-resolution failures as permanent worker unavailability;
// never disable the worker on transient runtime ENOENT/application errors.
const WORKER_BOOTSTRAP_FALLBACK_RE = /ERR_WORKER|ERR_MODULE_NOT_FOUND|asar|Cannot find module|导出工作线程意外终止|导出工作线程退出/i

let activeWorker = null
let idleTimer = null
let requestCounter = 0
let workerDisabled = false
let workerVerified = false
const pending = new Map()

function clearIdleTimer() {
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
}

function scheduleIdleShutdown() {
  clearIdleTimer()
  if (pending.size > 0 || !activeWorker) return
  activeWorker.unref?.()
  idleTimer = setTimeout(() => {
    idleTimer = null
    if (pending.size === 0 && activeWorker) {
      const w = activeWorker
      activeWorker = null
      w.terminate().catch(() => {})
    }
  }, 15000)
  idleTimer.unref?.()
}

function teardownWorker(reason) {
  clearIdleTimer()
  const w = activeWorker
  activeWorker = null
  for (const [id, entry] of pending) {
    pending.delete(id)
    entry.cleanup?.()
    entry.reject(reason || new Error('导出工作线程意外终止'))
  }
  if (w) w.terminate().catch(() => {})
}

function ensureWorker() {
  if (activeWorker) {
    clearIdleTimer()
    activeWorker.ref?.()
    return activeWorker
  }
  const worker = new Worker(workerUrl)
  worker.on('message', msg => {
    workerVerified = true
    const entry = pending.get(msg?.id)
    if (!entry) return
    pending.delete(msg.id)
    entry.cleanup?.()
    if (msg.ok) {
      const res = msg.result
      if (res?.body instanceof Uint8Array && !Buffer.isBuffer(res.body)) {
        res.body = Buffer.from(res.body.buffer, res.body.byteOffset, res.body.byteLength)
      }
      entry.resolve(res)
    } else {
      const err = new Error(msg.error?.message || '导出生成失败')
      if (msg.error?.code) err.code = msg.error.code
      entry.reject(err)
    }
    scheduleIdleShutdown()
  })
  worker.on('error', err => teardownWorker(err))
  worker.on('exit', code => {
    if (activeWorker === worker) {
      activeWorker = null
      if (pending.size > 0) {
        teardownWorker(new Error(`导出工作线程退出（code ${code}）`))
      }
    }
  })
  activeWorker = worker
  return worker
}

function estimateRowCount(doc) {
  return (
    (doc?.tables || []).reduce((sum, t) => sum + (t?.rows?.length || 0), 0) +
    (doc?.sections || []).reduce((sum, s) => sum + (s?.tables || []).reduce((a, t) => a + (t?.rows?.length || 0), 0), 0)
  )
}

export function shouldOffloadHtmlForPdf(doc, options = {}) {
  if (options.inWorker || workerDisabled) return false
  if (options.engine === 'pdfkit' || typeof globalThis.__polarisPrintHtmlToPdf !== 'function') return false
  return estimateRowCount(doc) >= 30 || (doc?.sections?.length || 0) >= 12 || (doc?.tables?.length || 0) >= 2
}

export function shouldOffloadExport(doc, format, options = {}) {
  if (options.inWorker || workerDisabled) return false
  if (format === 'pdf' && options.engine !== 'pdfkit' && typeof globalThis.__polarisPrintHtmlToPdf === 'function') {
    return false
  }
  return format === 'docx' || format === 'xlsx' || estimateRowCount(doc) >= 30 || (doc?.sections?.length || 0) >= 12
}

function runWorkerTask(payload, options = {}, fallbackFn = null) {
  const { signal } = options || {}
  if (signal?.aborted) {
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('已取消导出'))
  }
  if (workerDisabled && typeof fallbackFn === 'function') {
    return Promise.resolve().then(() => fallbackFn())
  }
  return new Promise((resolve, reject) => {
    let worker
    try {
      worker = ensureWorker()
    } catch (err) {
      workerDisabled = true
      if (typeof fallbackFn === 'function') {
        Promise.resolve(fallbackFn()).then(resolve, reject)
        return
      }
      reject(err)
      return
    }
    const id = ++requestCounter
    const onAbort = () => {
      if (!pending.has(id)) return
      pending.delete(id)
      // Ask worker to abort cooperatively first so child processes & temp dirs clean up in finally().
      try { worker.postMessage({ type: 'cancel', id }) } catch {}
      reject(signal.reason instanceof Error ? signal.reason : new Error('已取消导出'))
      if (pending.size === 0) {
        const w = activeWorker
        const grace = setTimeout(() => {
          if (pending.size === 0 && activeWorker === w) {
            activeWorker = null
            w.terminate().catch(() => {})
          }
        }, 250)
        grace.unref?.()
      }
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort)
    }
    pending.set(id, {
      resolve,
      reject: err => {
        const errInfo = `${err?.code || ''} ${err?.message || ''}`
        if (!signal?.aborted && typeof fallbackFn === 'function' && WORKER_BOOTSTRAP_FALLBACK_RE.test(errInfo)) {
          if (!workerVerified) workerDisabled = true
          Promise.resolve(fallbackFn()).then(resolve, reject)
          return
        }
        reject(err)
      },
      cleanup,
    })
    try {
      worker.postMessage({ id, ...payload })
    } catch (postErr) {
      pending.delete(id)
      cleanup()
      if (!signal?.aborted && typeof fallbackFn === 'function') {
        Promise.resolve(fallbackFn()).then(resolve, reject)
      } else {
        reject(postErr)
      }
    }
  })
}

export function exportDocumentInWorker(doc, format, options = {}, fallbackFn = null) {
  const { signal, ...serializableOptions } = options || {}
  return runWorkerTask({ mode: 'export', doc, format, options: serializableOptions }, { signal }, fallbackFn)
}

export function renderHtmlInWorker(doc, options = {}, fallbackFn = null) {
  const { signal, ...serializableOptions } = options || {}
  return runWorkerTask({ mode: 'html', doc, options: serializableOptions }, { signal }, fallbackFn)
}

export function exportMentorsInWorker(builderArgs, format, options = {}, fallbackFn = null) {
  const { signal, ...serializableOptions } = options || {}
  const { matchFn, ...serializableBuilderArgs } = builderArgs || {}
  return runWorkerTask({ mode: 'mentors', builderArgs: serializableBuilderArgs, format, options: serializableOptions }, { signal }, fallbackFn)
}

export function exportChatInWorker(builderArgs, format, options = {}, fallbackFn = null) {
  const { signal, ...serializableOptions } = options || {}
  return runWorkerTask({ mode: 'chat', builderArgs, format, options: serializableOptions }, { signal }, fallbackFn)
}
