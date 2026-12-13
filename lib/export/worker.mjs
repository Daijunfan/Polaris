import { parentPort } from 'node:worker_threads'
import { matchScore } from '../match.js'
import { buildChatDocument } from './builders-chat.js'
import { buildFromMentors } from './builders-mentors.js'
import { renderHtml } from './html.js'
import { exportDocument } from './index.js'
import { normalizeExportDocument } from './model.js'

const activeControllers = new Map()

if (parentPort) {
  parentPort.on('message', async message => {
    if (message?.type === 'cancel') {
      const ctrl = activeControllers.get(message.id)
      if (ctrl) ctrl.abort(new Error('已取消导出'))
      return
    }
    const { id, mode = 'export', doc, builderArgs, format, options } = message || {}
    const controller = new AbortController()
    activeControllers.set(id, controller)
    try {
      let result
      if (mode === 'html') {
        const normalized = options?._alreadyNormalized ? doc : normalizeExportDocument(doc)
        const html = renderHtml(normalized, { ...options, _alreadyNormalized: true })
        result = { html, title: normalized.title }
      } else if (mode === 'mentors') {
        const built = buildFromMentors({ ...builderArgs, matchFn: matchScore })
        if (controller.signal.aborted) throw new Error('已取消导出')
        if (format === 'html_only') {
          const html = renderHtml(built, { ...options, _alreadyNormalized: true })
          result = { html, title: built.title }
        } else {
          result = await exportDocument(built, format, { ...options, inWorker: true, _alreadyNormalized: true, signal: controller.signal })
        }
      } else if (mode === 'chat') {
        const built = buildChatDocument(builderArgs)
        if (controller.signal.aborted) throw new Error('已取消导出')
        if (format === 'html_only') {
          const html = renderHtml(built, { ...options, _alreadyNormalized: true })
          result = { html, title: built.title }
        } else {
          result = await exportDocument(built, format, { ...options, inWorker: true, _alreadyNormalized: true, signal: controller.signal })
        }
      } else {
        result = await exportDocument(doc, format, { ...options, inWorker: true, signal: controller.signal })
      }
      if (controller.signal.aborted) throw new Error('已取消导出')
      parentPort.postMessage({ id, ok: true, result })
    } catch (error) {
      parentPort.postMessage({
        id,
        ok: false,
        error: {
          message: String(error?.message || error || '导出生成失败'),
          code: error?.code,
        },
      })
    } finally {
      activeControllers.delete(id)
    }
  })
}
