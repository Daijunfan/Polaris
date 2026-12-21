import {APP_NAME} from '../lib/brand.js'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { publicActivity, publicActivityList, publicArtifact, publicMessage, publicSource, publicSourceContent, publicText, publicTool } from '../lib/presentation.js'
import { nameVariants } from '../lib/insights.js'
import { loadData, maskStudentName } from '../lib/data.js'
import {
  getRuntimeVaultState,
  isVaultConfigured,
  restoreRuntimeVaultState,
  setRuntimeVaultKey,
  unlockBuiltinRuntime,
  verifyVaultKey,
  vaultFilePath,
  VAULT_NAMES,
} from '../lib/vault.js'
import {answerPolicy} from '../lib/answer-policy.js'
import { createToolRuntime, toolDefinitions } from '../lib/tools.js'
import { createStore } from './store.js'
import { createConfig } from './config.js'
import { chooseModel, discoverModels, testConnection } from './provider.js'
import { runAgent } from './agent.js'
import {sanitizeModelMessages,visibleHistory} from './context.js'
import {createWorkbench} from './workbench.js'
import {workbenchToolDefinition,profileToolDefinition} from './workbench-tool.js'
import {createProfiles} from './profile.js'
import {buildWorkspaceReportExportPayload, createExportService} from './export.js'
import {buildInsights} from '../lib/mentor-directory.js'
import {profileOptions} from '../lib/profile.js'
import { UPDATE_RELEASES_PAGE, checkLatestRelease, normalizeUpdatePrefs } from '../lib/updater.js'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const version = JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).version
let webUpdateState = {
  status: 'idle',
  available: false,
  supported: false,
  platform: process.platform,
  arch: process.arch,
  currentVersion: version,
  latestVersion: version,
  releaseName: '',
  releaseUrl: UPDATE_RELEASES_PAGE,
  publishedAt: null,
  notes: '',
  asset: null,
  checkedAt: null,
  progress: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  error: '',
  prefs: normalizeUpdatePrefs(),
}
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' }
const INTERNAL_FIELDS = new Set(['mentor_id', 'review_id', 'student_id', 'exam_id', 'profile_id', 'candidate_id', 'source_locator', 'original_sha256', 'sha256'])
const stripInternalRow = row => row && typeof row === 'object' ? Object.fromEntries(Object.entries(row).filter(([k]) => !INTERNAL_FIELDS.has(k))) : row

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}
function sendExport(res, { body, type, filename, name, extension, format }, { inline = false } = {}) {
  const finalName = filename || name || `polaris-export.${extension || format || 'bin'}`
  const ext = String(extension || format || 'bin').toLowerCase()
  const disposition = inline ? 'inline' : 'attachment'
  const responseType = inline && ['md', 'markdown', 'csv'].includes(ext) ? 'text/plain; charset=utf-8' : type
  res.writeHead(200, {
    'Content-Type': responseType,
    'Cache-Control': 'no-store',
    'X-Export-Filename': encodeURIComponent(finalName),
    'Content-Disposition': `${disposition}; filename="polaris-export.${ext}"; filename*=UTF-8''${encodeURIComponent(finalName)}`,
  })
  res.end(body)
}
async function readBody(req, { maxBytes = 1024 * 1024 } = {}) {
  let size = 0, chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBytes) throw new Error(`请求内容不能超过 ${Math.round(maxBytes / (1024 * 1024))} MB`)
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString() || '{}') }
  catch { throw new Error('请求体需要是合法 JSON') }
}

export function createApplication({ data = loadData(), store = createStore(), config = createConfig(store), frontend, staticDirectory = dist, reload = () => loadData(), vaultDir } = {}) {
  const active = new Map(), profiles = createProfiles(store)
  let currentData = data
  let apiTools, workbench, insightCache = null, revisionCounter = 0, dataRevision
  const exportService = createExportService({ store, getData: () => currentData, getWorkbench: () => workbench, getProfile: () => profiles.read() })
  function computeRevision(nextData, nextTools, counter) {
    return createHash('sha256').update(JSON.stringify({
      version,
      execution: 'ordinary-chat-v9',
      revision: counter,
      data: nextData,
      tools: toolDefinitions,
      catalog: nextTools.execute('catalog').datasets,
      answerPolicy,
    })).digest('hex')
  }
  function applyData(nextData) {
    currentData = nextData
    apiTools = createToolRuntime(currentData)
    workbench = createWorkbench({ store, data: currentData })
    insightCache = null
    dataRevision = computeRevision(currentData, apiTools, revisionCounter)
  }
  function reloadData() {
    const nextData = reload()
    revisionCounter += 1
    applyData(nextData)
  }
  applyData(data)
  function publicInsightEntry(entry) {
    if (!entry || typeof entry !== 'object') return entry
    const out = {
      key: entry.key,
      name: entry.name,
      college: entry.college,
      group: entry.group ?? null,
      rating: entry.rating ?? null,
      doctoral: Boolean(entry.doctoral),
      doctoralPrograms: entry.doctoralPrograms ?? null,
      title: entry.title ?? null,
      email: entry.email ?? null,
      homepage: entry.homepage ?? null,
      directions: entry.directions ?? null,
      ...(entry.research_areas && entry.research_areas !== entry.directions ? { research_areas: entry.research_areas } : {}),
      academicSummary: entry.academicSummary ?? null,
      enrollmentSignal: entry.enrollmentSignal ?? null,
      biography: entry.biography ?? null,
      projects: entry.projects ?? null,
      achievements: entry.achievements ?? null,
      admissions: entry.admissions ?? null,
      students: entry.students ?? null,
      exam: entry.exam ?? null,
      recommended: entry.recommended ?? null,
      ...(entry.studentNames?.length ? { studentNames: entry.studentNames } : {}),
      flags: entry.flags || [],
      fingerprint: entry.fingerprint || {},
      supervisor: entry.supervisor ?? null,
      supervisors: entry.supervisors || [],
      quote: entry.quote ?? null,
      evidence: entry.evidence || null,
      stipend: entry.stipend ?? null,
    }
    return out
  }
  function insights(){
    if(insightCache)return insightCache
    const {mentors,count}=buildInsights(currentData)
    const slimMentors = {}
    for (const [k, entry] of Object.entries(mentors)) {
      slimMentors[k] = publicInsightEntry(entry)
    }
    return insightCache={mentors:slimMentors,count}
  }
  let shuttingDown = false
  const activeRequests = new Set()
  const activeExports = new Set()
  function trackRequestAbort(res) {
    const controller = new AbortController()
    activeRequests.add(controller)
    const onClose = () => { if (!res.writableEnded) controller.abort('client_closed') }
    res.once('close', onClose)
    return {
      signal: controller.signal,
      trackPromise: promise => {
        activeExports.add(promise)
        return promise.finally(() => activeExports.delete(promise))
      },
      done: () => {
        res.off('close', onClose)
        activeRequests.delete(controller)
      },
    }
  }
  const snapshot = chat => ({ ...store.publicChat(chat), running: active.has(chat.id) })
  function launch(chat, text, replacesMessageId) {
    if (shuttingDown) throw new Error('服务正在停止，请稍后继续')
    if (active.has(chat.id)) throw new Error('这条对话仍在生成，请稍候或先停止')
    const steerQueue = []
    let stepController = null
    const run = {
      controller: new AbortController(),
      sinks: new Set(),
      steer(steerText) {
        const clean = String(steerText || '').trim()
        if (!clean) return null
        const entry = { id: `steer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: clean, at: new Date().toISOString() }
        steerQueue.push(entry)
        try { stepController?.abort('steer') } catch {}
        return entry
      },
      consumeSteers() { return steerQueue.length ? steerQueue.splice(0, steerQueue.length) : [] },
      hasSteers() { return steerQueue.length > 0 },
      setStepController(ctrl) { stepController = ctrl },
    }
    active.set(chat.id, run)
    store.pin?.(chat.id)
    let visibleText = ''
    const generatedFilenames = new Set()
    const emit = (event, payload) => {
      if (event === 'file' && payload?.name) generatedFilenames.add(payload.name)
      const preserveFilenames = generatedFilenames.size ? [...generatedFilenames] : undefined
      if (event === 'start' || event === 'done') payload = { ...payload, message: publicMessage(payload.message,{question:chat.latestUserText}) }
      if (event === 'tool_start') payload = publicTool(payload)
      if (event === 'tool_end') payload = { tool: publicTool(payload.tool, { preserveFilenames }), sources: payload.sources.map(publicSource) }
      if (event === 'artifact') {
        const streaming = Boolean(payload?.streaming), expectedRows = Number.isFinite(payload?.expected_rows) ? payload.expected_rows : undefined
        payload = publicArtifact(payload,{question:chat.latestUserText})
        if (!payload) return
        if (streaming) payload = { ...payload, streaming: true, ...(expectedRows != null ? { expected_rows: expectedRows } : {}) }
      }
      if (event === 'delta') {
        // delivery.js already projects publicText incrementally; emit O(1) delta text instead of quadratic full content.
        const nextText = typeof payload.text === 'string' ? payload.text : ''
        const nextContent = typeof payload.content === 'string' ? payload.content : (visibleText + nextText)
        if (nextContent.startsWith(visibleText)) {
          const appended = nextContent.slice(visibleText.length)
          if (!appended) return
          visibleText = nextContent
          payload = { text: appended }
        } else {
          const content = publicText(nextContent, { streaming: true, question: chat.latestUserText, preserveFilenames })
          visibleText = content
          payload = { content, text: '' }
        }
      }
      if (event === 'progress') { payload = { text: publicText(payload.text), content: publicText(payload.content, { preserveFilenames }), ...(payload.activity?{activity:publicActivityList(payload.activity)}:{}) }; visibleText = payload.content }
      if (event === 'steer') {
        if (payload?.resetContent) visibleText = ''
        payload = {
          ...payload,
          steers: (payload?.steers || []).map(s => ({ id: s.id, text: publicText(s.text), at: s.at })),
          ...(payload?.activity ? { activity: publicActivityList(payload.activity) } : {}),
        }
      }
      if (event === 'error') payload = { ...payload, error: publicText(payload.error) }
      for (const sink of run.sinks) sink(event, payload)
    }
    run.promise = Promise.resolve().then(() => runAgent({ chat, text, replacesMessageId, data: currentData, dataRevision, store,workbench,profiles, exportService, config: config.effective(), emit, signal: run.controller.signal, steerController: run }))
      .then(message => emit('done', { message, usage: chat.usage, chat: { ...snapshot(chat), running: false } }))
      .catch(error => emit('error', { error: run.controller.signal.reason === 'shutdown' ? '服务重启中断了生成，可以直接重试' : run.controller.signal.aborted ? '已停止生成' : config.redact(error.message), canceled: run.controller.signal.aborted, chat: { ...snapshot(chat), running: false } }))
      .finally(() => { active.delete(chat.id); store.unpin?.(chat.id); emit('end') })
    return run
  }
  function attach(req, res, chat, run, initial = false) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
    res.flushHeaders()
    const sink = (event, payload) => {
      if (event === 'end') { clearInterval(heartbeat); res.end(); return }
      if (!res.destroyed && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)
    }
    const heartbeat = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n')
      else clearInterval(heartbeat)
    }, 15000)
    if (run) run.sinks.add(sink)
    if (!initial) sink('sync', snapshot(chat))
    if (!run) { sink('done', { message: publicMessage(chat.messages.at(-1),{question:chat.latestUserText}), chat: snapshot(chat), usage: chat.usage }); sink('end'); return }
    res.on('close', () => {
      clearInterval(heartbeat); run.sinks.delete(sink)
    })
  }
  function validateChatStructure(chat) {
    if (chat == null) return
    if (!Array.isArray(chat.messages)) {
      const err = new Error('对话消息结构损坏（缺少 messages 数组）')
      err.isStructureError = true
      throw err
    }
    const last = chat.messages.at(-1)
    if (last != null && typeof last !== 'object') {
      const err = new Error('对话消息结构损坏（消息记录非法）')
      err.isStructureError = true
      throw err
    }
    if (last?.tools != null && !Array.isArray(last.tools)) {
      const err = new Error('对话消息结构损坏（tools 非数组）')
      err.isStructureError = true
      throw err
    }
    if (last?.activity != null && !Array.isArray(last.activity)) {
      const err = new Error('对话消息结构损坏（activity 非数组）')
      err.isStructureError = true
      throw err
    }
  }
  function reconcileInterruptedChat(chat) {
    validateChatStructure(chat)
    const last = chat?.messages?.at(-1)
    if (!last || last.status !== 'running' || active.has(chat.id)) return false
    for (const t of last.tools || []) { if (t && t.status === 'running') { t.status = 'canceled'; t.summary = '服务重启中断' } }
    for (const step of last.activity || []) { if (step && step.status === 'running') { step.status = 'canceled'; step.finishedAt = new Date().toISOString() } }
    Object.assign(last, { status: 'canceled', error: '上次生成被服务重启中断，可以直接重试' })
    chat.modelMessages = sanitizeModelMessages(chat.modelMessages)
    return true
  }
  // Interrupted requests remain visible and can be retried explicitly; quarantine ONLY confirmed unreadable/malformed chats.
  queueMicrotask(()=>{
    let pending = []
    try { pending = store.list({ onlyRunning: true }) } catch (err) { console.error('[Polaris startup] 读取中断对话列表失败：', err.message); return }
    for(const item of pending){
      let chat
      let changed = false
      try {
        chat = store.get(item.id)
        changed = reconcileInterruptedChat(chat)
      } catch (err) {
        if (err?.isSyntaxError || err?.isStructureError) {
          console.error(`[Polaris startup] 隔离损坏对话 ${item.id}（已保留原文件）：`, err.message)
          try { store.markCorrupt?.(item.id, err.message) } catch {}
        } else {
          console.error(`[Polaris startup] 读取中断对话 ${item.id} 遭遇瞬态 I/O 错误（保持原状待重试）：`, err.message)
        }
        continue
      }
      if (changed) {
        try {
          store.save(chat)
        } catch (saveErr) {
          console.error(`[Polaris startup] 修复中断对话 ${item.id} 保存失败（保留原对话待重试）：`, saveErr.message)
        }
      }
    }
  })
  async function handler(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    try {
      const url = new URL(req.url, 'http://localhost'), route = url.pathname
      if (!route.startsWith('/api/')) {
        if (frontend) return frontend(req, res)
        const directory = path.resolve(staticDirectory), relative = decodeURIComponent(route), file = path.resolve(directory, '.' + relative)
        if ((file !== directory && !file.startsWith(directory + path.sep)) || relative.includes('\0')) return json(res, 404, { error: '未找到页面' })
        const fileExists = fs.existsSync(file) && fs.statSync(file).isFile()
        const isStaticAssetReq = relative.startsWith('/assets/') || /\.(?:js|mjs|css|map|svg|png|jpg|jpeg|gif|webp|ico|woff2?|ttf|json)$/i.test(relative)
        if (!fileExists && isStaticAssetReq) {
          return json(res, 404, { error: '静态资源不存在，请刷新页面重试' })
        }
        const target = fileExists ? file : path.join(directory, 'index.html')
        if (!fs.existsSync(target)) return json(res, 503, { error: '前端尚未构建，请先运行 npm run build，或使用 npm run dev' })
        try {
          const body = await fs.promises.readFile(target)
          if (!res.headersSent) {
            res.writeHead(200, {
              'Content-Type': mime[path.extname(target)] || 'application/octet-stream',
              'Content-Length': body.length,
              'Cache-Control': target.endsWith('index.html') ? 'no-store' : 'public, max-age=3600',
            })
          }
          res.end(body)
        } catch (err) {
          if (!res.headersSent) {
            json(res, err?.code === 'ENOENT' ? 404 : 500, { error: '静态资源读取失败，请刷新重试' })
          } else if (!res.destroyed) {
            res.destroy()
          }
        }
        return
      }
      // This is a local, single-user app. Browser requests must come from this origin.
      if(!['localhost','127.0.0.1','[::1]'].includes(new URL(`http://${req.headers.host}`).hostname))return json(res,403,{error:'本地接口仅允许本机地址访问'})
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return json(res, 403, { error: '仅允许当前应用页面访问本地 API' })
      if (req.method === 'GET' && route === '/api/health') {
        return json(res, 200, {
          ok: true,
          status: 'ok',
          name: APP_NAME,
          version,
          vault_locked: Boolean(currentData?.metadata?.vault_locked),
          mentor_count: currentData?.mentors?.length ?? 0,
          data_revision: dataRevision,
          data_dir_hash: store.dirHash,
        })
      }
      if (req.method === 'GET' && route === '/api/update/status') {
        if (globalThis.__polarisDesktopUpdater) {
          return json(res, 200, globalThis.__polarisDesktopUpdater.getState())
        }
        return json(res, 200, webUpdateState)
      }
      if (req.method === 'POST' && route === '/api/update/check') {
        if (globalThis.__polarisDesktopUpdater) {
          return json(res, 200, await globalThis.__polarisDesktopUpdater.check({ silent: false }))
        }
        try {
          const result = await checkLatestRelease({ currentVersion: version })
          webUpdateState = { ...webUpdateState, ...result }
          return json(res, 200, webUpdateState)
        } catch (err) {
          webUpdateState = { ...webUpdateState, status: 'error', checkedAt: new Date().toISOString(), error: err?.message || '检查更新失败' }
          return json(res, 200, webUpdateState)
        }
      }
      if (req.method === 'PUT' && route === '/api/update/prefs') {
        const input = await readBody(req)
        if (globalThis.__polarisDesktopUpdater) {
          return json(res, 200, await globalThis.__polarisDesktopUpdater.savePrefs(input))
        }
        webUpdateState = { ...webUpdateState, prefs: normalizeUpdatePrefs({ ...webUpdateState.prefs, ...input }) }
        return json(res, 200, webUpdateState)
      }
      if (req.method === 'POST' && route === '/api/update/apply') {
        if (globalThis.__polarisDesktopUpdater) {
          return json(res, 200, await globalThis.__polarisDesktopUpdater.apply())
        }
        return json(res, 400, { error: '网页版暂不支持自动替换安装，请前往发布页下载桌面客户端' })
      }
      if (req.method === 'GET' && route === '/api/vault/status') {
        const locked = Boolean(currentData?.metadata?.vault_locked)
        const mode = currentData?.metadata?.vault_mode || (locked ? 'locked' : (isVaultConfigured() ? 'custom' : 'builtin'))
        const datasets = VAULT_NAMES.map(name => ({
          name,
          sealed: fs.existsSync(vaultFilePath(name, vaultDir)),
        }))
        return json(res, 200, {
          locked,
          mode,
          configured: isVaultConfigured(),
          datasets,
          cipher: 'AES-256-GCM+scrypt+Brotli',
          vaults: VAULT_NAMES.length,
        })
      }
      if (req.method === 'POST' && route === '/api/vault/unlock') {
        const body = await readBody(req)
        const mode = body?.mode === 'builtin' ? 'builtin' : 'custom'
        const rawKey = body?.key ?? body?.vaultKey
        const trimmedKey = typeof rawKey === 'string' ? rawKey.trim() : ''
        if (mode !== 'builtin' && trimmedKey.length < 16) {
          return json(res, 400, {
            ok: false,
            error: 'MENTOR_VAULT_KEY 长度不足（需至少 16 字符高熵密钥）',
            code: 'ERR_VAULT_LOCKED',
          })
        }
        try {
          verifyVaultKey(trimmedKey, { dir: vaultDir, allowBuiltin: mode === 'builtin' })
        } catch (error) {
          if (error.code === 'ERR_VAULT_AUTH_FAILED') {
            return json(res, 403, { ok: false, error: config.redact(error.message), code: error.code })
          }
          if (error.code === 'ERR_VAULT_LOCKED') {
            return json(res, 400, { ok: false, error: config.redact(error.message), code: error.code })
          }
          if (['ENOENT', 'ERR_VAULT_CORRUPT', 'ERR_VAULT_MAGIC'].includes(error.code)) {
            return json(res, 500, { ok: false, error: config.redact(error.message), code: error.code })
          }
          throw error
        }
        const prevVaultState = getRuntimeVaultState()
        const prevData = currentData
        const prevRevisionCounter = revisionCounter
        if (mode === 'builtin' && !trimmedKey) {
          unlockBuiltinRuntime()
        } else {
          setRuntimeVaultKey(trimmedKey)
        }
        try {
          reloadData()
        } catch (error) {
          restoreRuntimeVaultState(prevVaultState)
          revisionCounter = prevRevisionCounter
          if (['ERR_VAULT_AUTH_FAILED', 'ERR_VAULT_LOCKED'].includes(error.code)) {
            return json(res, 403, { ok: false, unlocked: false, error: config.redact(error.message), code: error.code })
          }
          if (['ENOENT', 'ERR_VAULT_CORRUPT', 'ERR_VAULT_MAGIC'].includes(error.code)) {
            return json(res, 500, { ok: false, unlocked: false, error: config.redact(error.message), code: error.code })
          }
          return json(res, 500, { ok: false, unlocked: false, error: config.redact(error.message || '数据重载失败'), ...(error.code ? { code: error.code } : {}) })
        }
        if (currentData?.metadata?.vault_locked) {
          restoreRuntimeVaultState(prevVaultState)
          revisionCounter = prevRevisionCounter
          applyData(prevData)
          return json(res, 500, {
            ok: false,
            unlocked: false,
            error: '加密数据库解锁后仍处于锁定状态，已回滚运行时状态',
            code: 'ERR_VAULT_LOCKED',
          })
        }
        return json(res, 200, {
          ok: true,
          unlocked: true,
          locked: false,
          mode: currentData?.metadata?.vault_mode || mode,
          mentor_count: currentData?.mentors?.length ?? 0,
          mentors: currentData?.mentors?.length ?? 0,
          reviews: currentData?.reviews?.length ?? 0,
          data_revision: dataRevision,
        })
      }
      if(req.method==='GET'&&route==='/api/workbench')return json(res,200,workbench.snapshot())
      if(req.method==='POST'&&route==='/api/membership/experience')return json(res,200,workbench.setExperience((await readBody(req)).tier))
      if(req.method==='GET'&&route==='/api/insights')return json(res,200,insights())
      if(req.method==='GET'&&route==='/api/profile')return json(res,200,{profile:profiles.read(),options:profileOptions})
      if(req.method==='PUT'&&route==='/api/profile')return json(res,200,{profile:profiles.update(await readBody(req)),options:profileOptions})
      if(req.method==='DELETE'&&route==='/api/profile')return json(res,200,{profile:profiles.reset(),options:profileOptions})
      if(req.method==='GET'&&route==='/api/workbench/directory')return json(res,200,workbench.directory(url.searchParams.get('q')||'',url.searchParams.get('college')||'',Number(url.searchParams.get('offset')||0),url.searchParams.get('sort')||''))
      if(req.method==='GET'&&route==='/api/workbench/export'){
        const fmt=(url.searchParams.get('format')||'html').toLowerCase()
        const snap=url.searchParams.get('snapshot')||undefined
        const scope=url.searchParams.get('scope')||undefined
        if(['xlsx','pdf','docx','txt'].includes(fmt)){
          const reqAbort=trackRequestAbort(res)
          try{
            const result=await reqAbort.trackPromise(exportService.resolveExport({format:fmt,kind:scope==='library'?'preset':'comparison',preset:scope==='library'?'library':undefined,snapshot:snap,scope},apiTools,{signal:reqAbort.signal}))
            sendExport(res,result);return
          }finally{reqAbort.done()}
        }
        const result=workbench.report(fmt,snap,{scope})
        sendExport(res,{...result,filename:'导师对比报告.'+result.extension});return
      }
      if(req.method==='POST'&&route==='/api/workbench/export'){
        const input=await readBody(req),fmt=String(input.format||'html').toLowerCase()
        if(['xlsx','pdf','docx','txt'].includes(fmt)){
          const reqAbort=trackRequestAbort(res)
          try{
            const result=await reqAbort.trackPromise(exportService.resolveExport(buildWorkspaceReportExportPayload(input),apiTools,{signal:reqAbort.signal}))
            sendExport(res,result);return
          }finally{reqAbort.done()}
        }
        const result=workbench.report(fmt,input.snapshot,{scope:input.scope,mentors:input.keys||input.mentors,fields:input.fields,includeNotes:input.include_notes})
        sendExport(res,{...result,filename:'导师资料.'+result.extension});return
      }
      if(req.method==='POST'&&route==='/api/export'){
        const input=await readBody(req,{maxBytes:12*1024*1024})
        const reqAbort=trackRequestAbort(res)
        try{
          const result=await reqAbort.trackPromise(exportService.resolveExport(input,apiTools,{signal:reqAbort.signal}))
          sendExport(res,result);return
        }finally{reqAbort.done()}
      }
      const exportFileMatch=route.match(/^\/api\/exports\/([\w-]+)$/)
      if(req.method==='GET'&&exportFileMatch){
        const file=await exportService.getExport(exportFileMatch[1])
        const inline=url.searchParams.get('inline')==='1'||url.searchParams.get('inline')==='true'
        sendExport(res,file,{inline});return
      }
      if(req.method==='POST'&&route==='/api/workbench/items')return json(res,200,workbench.addItems((await readBody(req)).mentors))
      if(req.method==='PUT'&&route==='/api/workbench/comparison')return json(res,200,workbench.setComparison((await readBody(req)).mentors))
      if(req.method==='PATCH'&&route==='/api/workbench/comparison')return json(res,200,workbench.patchComparison(await readBody(req)))
      if(req.method==='POST'&&route==='/api/workbench/comparison/check')return json(res,200,workbench.checkComparison((await readBody(req)).mentors))
      if(req.method==='PUT'&&route==='/api/workbench/fields')return json(res,200,workbench.setFields((await readBody(req)).fields))
      if(req.method==='POST'&&route==='/api/workbench/lists')return json(res,200,workbench.addList((await readBody(req)).name))
      if(req.method==='POST'&&route==='/api/workbench/snapshots'){const input=await readBody(req);return json(res,200,workbench.addSnapshot(input.name,input.conclusion))}
      if(req.method==='POST'&&route==='/api/workbench/templates')return json(res,200,workbench.addTemplate((await readBody(req)).name))
      if(req.method==='POST'&&route==='/api/workbench/goal')return json(res,200,workbench.setGoal((await readBody(req)).goal))
      if(req.method==='POST'&&route==='/api/workbench/analyze')return json(res,200,workbench.analyze((await readBody(req)).filters))
      if(req.method==='POST'&&route==='/api/workbench/views'){const input=await readBody(req);return json(res,200,workbench.addView(input.name,input.filters))}
      if(req.method==='POST'&&route==='/api/workbench/scenarios/compare')return json(res,200,workbench.compareScenarios((await readBody(req)).ids))
      const viewMatch=route.match(/^\/api\/workbench\/views\/([\w-]+)$/)
      if(viewMatch&&req.method==='GET')return json(res,200,workbench.getView(viewMatch[1]))
      if(viewMatch&&req.method==='DELETE')return json(res,200,workbench.deleteView(viewMatch[1]))
      const reportMatch=route.match(/^\/api\/workbench\/reports\/([\w-]+)$/)
      if(req.method==='GET'&&reportMatch){
        const file=workbench.getReport(reportMatch[1])
        const inline=url.searchParams.get('inline')==='1'||url.searchParams.get('inline')==='true'
        sendExport(res,file,{inline});return
      }
      const workspaceMatch=route.match(/^\/api\/workbench\/(items|lists|snapshots|templates|mentors)\/([\w-]+)(?:\/(restore))?$/)
      if(workspaceMatch){
        const [,kind,id,action]=workspaceMatch
        if(req.method==='GET'&&kind==='mentors')return json(res,200,workbench.detail(id))
        if(req.method==='GET'&&kind==='snapshots')return json(res,200,workbench.getSnapshot(id))
        if(req.method==='POST'&&kind==='items'&&action==='restore')return json(res,200,workbench.restoreItem(id))
        if(req.method==='POST'&&kind==='snapshots'&&action==='restore')return json(res,200,workbench.restoreSnapshot(id))
        if(req.method==='POST'&&kind==='templates'&&action==='restore')return json(res,200,workbench.restoreTemplate(id))
        if(req.method==='PATCH'&&kind==='items')return json(res,200,workbench.updateItem(id,await readBody(req)))
        if(req.method==='PATCH'&&kind==='lists')return json(res,200,workbench.updateList(id,await readBody(req)))
        if(req.method==='DELETE'&&['items','lists','snapshots','templates'].includes(kind))return json(res,200,workbench[{items:'removeItem',lists:'deleteList',snapshots:'deleteSnapshot',templates:'deleteTemplate'}[kind]](id))
      }
      if (req.method === 'GET' && route === '/api/data') return json(res, 200, { metadata: { name: currentData.metadata.name, year: currentData.metadata.year, scope: currentData.metadata.scope, colleges: currentData.metadata.colleges, profile_colleges: currentData.metadata.profile_colleges, counts: currentData.metadata.counts }, sources: currentData.sources.map(publicSource) })
      const sourceMatch=route.match(/^\/api\/sources\/(S\d+)$/)
      if(req.method==='GET'&&sourceMatch){
        const source=currentData.sources.find(source=>source.id===sourceMatch[1])
        if(!source)return json(res,404,{error:'这条资料暂未收录'})
        const content=publicSourceContent(currentData,source)
        const mentorQuery=(url.searchParams.get('mentor')||'').trim()
        const keywordQuery=(url.searchParams.get('q')||'').trim()
        const rawEntries=Array.isArray(content.entries)?content.entries:[]
        const hasTable=Boolean(content.table&&Array.isArray(content.table.rows))
        const totalTableRows=hasTable?content.table.rows.length:0
        const totalEntries=rawEntries.length+totalTableRows
        if(mentorQuery||keywordQuery){
          const mentorNeedles=mentorQuery?[...new Set([mentorQuery,...nameVariants(mentorQuery)])].map(v=>v.toLocaleLowerCase()):[]
          const maskedKeyword=keywordQuery?maskStudentName(keywordQuery):null
          const keywordNeedles=keywordQuery?[...new Set([keywordQuery,...(maskedKeyword?[maskedKeyword]:[]),...nameVariants(keywordQuery)])].map(v=>v.toLocaleLowerCase()):[]
          const matched=[]
          for(const entry of rawEntries){
            const titleLower=String(entry.title||'').toLocaleLowerCase()
            const textLower=String(entry.text||'').toLocaleLowerCase()
            const combined=`${titleLower}\n${textLower}`
            if(mentorNeedles.length&&!mentorNeedles.some(needle=>combined.includes(needle)))continue
            if(keywordNeedles.length&&!keywordNeedles.some(needle=>combined.includes(needle)))continue
            const titleHit=mentorNeedles.length?mentorNeedles.some(needle=>titleLower.includes(needle)):keywordNeedles.some(needle=>titleLower.includes(needle))
            matched.push({entry,rank:titleHit?0:1})
          }
          matched.sort((a,b)=>a.rank-b.rank)
          const filteredEntries=matched.map(item=>item.entry)
          let filteredTable=content.table
          let matchedTableRows=0
          if(hasTable){
            const tableDataset=source.kind==='历史成绩'?'exams':source.kind==='师生关联'?'students':null
            const rawTableRows=tableDataset?(currentData[tableDataset]||[]).filter(row=>row.source_ids?.includes(source.id)):[]
            const tableHasMentorColumn=content.table.columns.some(col=>col.key==='mentor_name')||rawTableRows.some(row=>row?.mentor_name)
            const nextRows=content.table.rows.filter((row,idx)=>{
              const mentorName=row.mentor_name??rawTableRows[idx]?.mentor_name??''
              const mentorLower=String(mentorName||'').toLocaleLowerCase()
              const combined=[mentorName,...Object.values(row).filter(v=>v!=null)].map(v=>String(v)).join('\n').toLocaleLowerCase()
              if(mentorNeedles.length){
                const target=tableHasMentorColumn?mentorLower:combined
                if(!mentorNeedles.some(needle=>target.includes(needle)))return false
              }
              if(keywordNeedles.length&&!keywordNeedles.some(needle=>combined.includes(needle)))return false
              return true
            })
            matchedTableRows=nextRows.length
            filteredTable={...content.table,rows:nextRows}
          }
          const matchedTotal=filteredEntries.length+matchedTableRows
          const filteredBy={...(mentorQuery?{mentor:mentorQuery}:{}),...(keywordQuery?{q:keywordQuery}:{})}
          const tableMeta=hasTable?{table:filteredTable,total_table_rows:totalTableRows,matched_table_rows:matchedTableRows}:{}
          const cap=20
          if(source.kind==='第三方评价'&&filteredEntries.length>cap){
            return json(res,200,{...content,...tableMeta,entries:filteredEntries.slice(0,cap),truncated:true,total_entries:totalEntries,matched_entries:matchedTotal,filtered_by:filteredBy,protection_notice:'匹配到的评价较多，当前展示前 20 条相关摘要；可输入更具体的导师姓名进一步定位。'})
          }
          return json(res,200,{...content,...tableMeta,entries:filteredEntries,truncated:false,total_entries:totalEntries,matched_entries:matchedTotal,filtered_by:filteredBy})
        }
        if(source.kind==='第三方评价'&&rawEntries.length>20){
          return json(res,200,{...content,entries:rawEntries.slice(0,20),truncated:true,total_entries:totalEntries,protection_notice:'该资料收录评价较多，当前先展示前 20 条摘要；可在下方搜索框输入导师姓名查看对应评价，或直接向北极星提问核验。'})
        }
        return json(res,200,hasTable?{...content,total_entries:totalEntries,total_table_rows:totalTableRows}:content)
      }
      if (req.method === 'GET' && route === '/api/config') return json(res, 200, config.publicConfig())
      if (req.method === 'POST' && route === '/api/config/test') {
        const input = await readBody(req)
        const candidate = config.candidate(input)
        const result = await testConnection(candidate)
        return json(res, 200, result)
      }
      if (req.method === 'PUT' && route === '/api/config/execution') return json(res, 200, config.updateExecution(await readBody(req)))
      if ((req.method === 'GET' || req.method === 'POST') && route === '/api/models') {
        const candidate = req.method === 'POST' ? config.candidate(await readBody(req)) : config.effective()
        if (!candidate.apiKey) throw new Error('请先填写 API Key 和 URL')
        const cached = config.publicConfig().models
        const models = req.method === 'GET' && !url.searchParams.has('refresh') && cached.length && cached.every(m => m.reasoning) ? cached : await discoverModels(candidate)
        if (req.method === 'GET') config.setModels(models)
        return json(res, 200, { models })
      }
      if (req.method === 'PUT' && route === '/api/config/model') {
        const { model } = await readBody(req)
        const result = config.selectModel(model)
        return json(res, 200, result)
      }
      if (req.method === 'PUT' && route === '/api/config') {
        const input = await readBody(req), candidate = config.candidate(input)
        let models = [], warning
        try { models = await discoverModels(candidate) }
        catch (error) {
          if (!candidate.model || ![404, 405].includes(error.status)) throw error
          warning = '该服务商不支持模型列表，已保存指定模型；首次对话将验证连接及工具调用能力。'
        }
        candidate.model ||= chooseModel(models.map(m => m.id), candidate.baseUrl)
        if (!candidate.model) throw new Error('请填写支持工具调用的模型 ID')
        const result = config.save(candidate, input, models)
        return json(res, 200, { ...result, warning })
      }
      if (req.method === 'GET' && route === '/api/usage') return json(res, 200, store.usage())
      if (req.method === 'GET' && route === '/api/tools') return json(res, 200, { tools: [...toolDefinitions,workbenchToolDefinition,profileToolDefinition] })
      const toolMatch = route.match(/^\/api\/tools\/([a-z_]+)$/)
      if (req.method === 'POST' && toolMatch) {
        const toolName = toolMatch[1], args = await readBody(req)
        if (['query', 'search', 'join'].includes(toolName) && Number.isInteger(args?.limit) && args.limit > 100) {
          return json(res, 403, { error: '为防止加密评价数据被批量导出搬迁，单次 HTTP Agent API 查询上限为 100 条；请通过筛选条件缩小范围或使用 aggregate 统计。', code: 'BULK_EXPORT_BLOCKED' })
        }
        const isAsyncExportTool = toolName === 'export_file' || (toolName === 'workspace' && args?.action === 'report' && ['xlsx', 'pdf', 'docx', 'txt'].includes(String(args?.format || '').toLowerCase()))
        let rawResult
        if (isAsyncExportTool) {
          const reqAbort = trackRequestAbort(res)
          try {
            const payload = toolName === 'workspace' ? buildWorkspaceReportExportPayload(args, { forTool: true }) : args
            rawResult = await reqAbort.trackPromise(exportService.executeTool(payload, apiTools, { signal: reqAbort.signal }))
          } finally {
            reqAbort.done()
          }
        } else {
          rawResult = toolName === 'workspace' ? workbench.execute(args, apiTools) : toolName === 'profile' ? profiles.execute(args) : apiTools.execute(toolName, args)
        }
        if (rawResult && Array.isArray(rawResult.rows)) {
          return json(res, 200, {
            ...rawResult,
            rows: rawResult.rows.map(stripInternalRow),
            ...(Array.isArray(rawResult.columns) ? { columns: rawResult.columns.filter(c => !INTERNAL_FIELDS.has(c.key)) } : {}),
          })
        }
        return json(res, 200, rawResult)
      }
      if (req.method === 'GET' && route === '/api/chats') return json(res, 200, { chats: store.list({ deleted: url.searchParams.get('deleted') === '1', query:url.searchParams.get('q') || '' }).map(c => ({ ...c, running: active.has(c.id) })) })
      if (req.method === 'DELETE' && route === '/api/chats' && url.searchParams.get('deleted') === '1') {
        return json(res, 200, { cleared: store.emptyTrash() })
      }
      if (req.method === 'POST' && route === '/api/chats') return json(res, 201, store.create())
      const chatMatch = route.match(/^\/api\/chats\/([\w-]+)(?:\/(messages|edit|cancel|steer|events|restore|retry|goal\/resume))?$/)
      if (chatMatch) {
        if (req.method === 'POST' && chatMatch[2] === 'restore') {
          const restored = store.restore(chatMatch[1])
          return restored ? json(res, 200, snapshot(restored)) : json(res, 404, { error: '回收站中没有这段对话' })
        }
        if (!chatMatch[2] && req.method === 'DELETE' && url.searchParams.get('permanent') === '1') {
          if (active.has(chatMatch[1])) return json(res, 409, { error: '请先停止正在生成的对话' })
          const purged = store.purge(chatMatch[1])
          return purged ? json(res, 200, { deleted: true, permanent: true }) : json(res, 404, { error: '回收站中没有这段对话' })
        }
        const chat = store.get(chatMatch[1])
        if (!chat) return json(res, 404, { error: '对话不存在' })
        if (!active.has(chat.id) && chat.messages?.at(-1)?.status === 'running') {
          try {
            if (reconcileInterruptedChat(chat)) {
              try { store.save(chat) } catch {}
            }
          } catch {}
        }
        if (!chatMatch[2] && req.method === 'PATCH') {
          const body = await readBody(req)
          if (body.title !== undefined) {
            if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 100) throw new Error('对话名称需为1–100个字符')
            chat.title = body.title.trim()
          }
          if (body.pinned !== undefined) {
            chat.pinned = Boolean(body.pinned)
          }
          if (body.title === undefined && body.pinned === undefined) throw new Error('请提供要更新的对话属性')
          store.save(chat)
          return json(res, 200, snapshot(chat))
        }
        if (!chatMatch[2] && req.method === 'GET') return json(res, 200, snapshot(chat))
        if (!chatMatch[2] && req.method === 'DELETE') {
          if (active.has(chat.id)) return json(res, 409, { error: '请先停止正在生成的对话' })
          store.remove(chat.id); return json(res, 200, { deleted: true })
        }
        if (chatMatch[2] === 'cancel' && req.method === 'POST') {
          active.get(chat.id)?.controller.abort('user'); return json(res, 200, { canceled: true })
        }
        if (chatMatch[2] === 'steer' && req.method === 'POST') {
          const body = await readBody(req)
          const rawMessage = body.message ?? body.text
          if (typeof rawMessage !== 'string' || !rawMessage.trim()) return json(res, 400, { error: '请输入要注入的引导内容' })
          if (rawMessage.trim().length > 20000) return json(res, 400, { error: '引导内容过长，请控制在 20000 字以内' })
          const run = active.get(chat.id)
          if (!run) return json(res, 409, { error: '当前没有正在进行的生成任务', running: false })
          const steer = run.steer(rawMessage.trim())
          return json(res, 202, { steered: true, steer })
        }
        if (chatMatch[2] === 'events' && req.method === 'GET') return attach(req, res, chat, active.get(chat.id))
        if(chatMatch[2]==='goal/resume')return json(res,410,{error:'请直接发送普通消息继续对话'})
        if(chatMatch[2]==='retry'&&req.method==='POST'){
          if(active.has(chat.id))return json(res,409,{error:'正在生成，请稍候或停止后重试'})
          const body=await readBody(req).catch(()=>({}))
          const targetIdx=body?.messageId?chat.messages.findIndex(m=>m.id===body.messageId&&m.role==='assistant'):chat.messages.length-1
          const target=targetIdx>=0?chat.messages[targetIdx]:null
          if(!target||target.role!=='assistant'||!['complete','error','canceled'].includes(target.status))return json(res,400,{error:'当前没有可以重新生成的回答'})
          if(!config.publicConfig().configured)throw new Error('请先配置可用模型')
          const isLast=targetIdx===chat.messages.length-1
          if(!isLast){
            chat.messages=chat.messages.slice(0,targetIdx+1)
          }
          const userIndex=chat.messages.findLastIndex(message=>message.role==='user')
          const question=userIndex>=0?chat.messages[userIndex].content:undefined
          const anchor=isLast?chat.modelMessages.findLastIndex(message=>message.role==='user'&&message.content===question):-1
          chat.modelMessages=anchor>=0?chat.modelMessages.slice(0,anchor+1):visibleHistory(chat.messages.slice(0,userIndex+1))
          const replacesMessageId=target.status==='complete'?target.id:target.replacesMessageId
          chat.latestUserText=question
          if(target.status!=='complete')chat.messages.pop()
          launch(chat,undefined,replacesMessageId)
          return json(res,202,snapshot(chat))
        }
        if (chatMatch[2] === 'edit' && req.method === 'POST') {
          const { messageId, text } = await readBody(req)
          if (typeof text !== 'string' || !text.trim() || text.length > 20000) return json(res, 400, { error: '请输入 1–20000 字的问题' })
          if (!config.publicConfig().configured) return json(res, 400, { error: '先在连接设置中填写 API Key 和 URL，并选择模型' })
          if (active.has(chat.id)) return json(res, 409, { error: '这条对话仍在生成，请先停止或使用实时引导' })
          const idx = chat.messages.findIndex(m => m.id === messageId && m.role === 'user')
          if (idx < 0) return json(res, 404, { error: '未找到要编辑的提问记录' })
          const question = text.trim().replace(/^\/goal(?:\s+|$)/i, '').trim()
          if (!question) return json(res, 400, { error: '请输入问题' })
          chat.messages = chat.messages.slice(0, idx)
          chat.modelMessages = visibleHistory(chat.messages)
          if (idx === 0) chat.title = question.slice(0, 32)
          chat.latestUserText = question
          store.save(chat)
          return attach(req, res, chat, launch(chat, question), true)
        }
        if (chatMatch[2] === 'messages' && req.method === 'POST') {
          const { text } = await readBody(req)
          if (typeof text !== 'string' || !text.trim() || text.length > 20000) return json(res, 400, { error: '请输入 1–20000 字的问题' })
          if (!config.publicConfig().configured) return json(res, 400, { error: '先在连接设置中填写 API Key 和 URL，并选择模型' })
          if (active.has(chat.id)) return json(res, 409, { error: '这条对话仍在生成，请稍候或先停止' })
          const question=text.trim().replace(/^\/goal(?:\s+|$)/i,'').trim()
          if(!question)return json(res,400,{error:'请输入问题'})
          return attach(req,res,chat,launch(chat,question),true)
        }
      }
      json(res, 404, { error: '未找到接口' })
    } catch (error) {
      if (!res.headersSent) json(res, 400, { error: config.redact(error.message), ...(error.code ? { code: error.code } : {}) })
      else res.end()
    }
  }
  return {
    handler,
    store,
    config,
    get data() { return currentData },
    get dataRevision() { return dataRevision },
    cancelAll: () => {
      shuttingDown = true
      for (const reqController of activeRequests) reqController.abort('shutdown')
      for (const run of active.values()) run.controller.abort('shutdown')
      return Promise.allSettled([
        ...[...active.values()].map(run => run.promise),
        ...activeExports,
      ]).finally(() => store.flush?.())
    },
  }
}

export async function startServer({ dev = false, port = Number(process.env.PORT || 3210), dataDir, store: providedStore, staticDirectory = dist, vaultDir, registerSignals = true, enforceSingleWriter = true } = {}) {
  const store = providedStore || createStore(dataDir, { lock: enforceSingleWriter ? { port } : false })
  let vite
  try {
    if (dev) {
      const { createServer } = await import('vite')
      vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' })
    }
    const app = createApplication({ store, frontend: vite?.middlewares, staticDirectory, vaultDir })
    const server = http.createServer(app.handler)
    server.requestTimeout = 0
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve) })
    const address = `http://127.0.0.1:${server.address().port}`
    if (enforceSingleWriter) store.updateLock({ address, port: server.address().port })
    console.log(`${APP_NAME} 已启动：${address}${dev ? '（开发模式）' : ''}`)
    console.log('在浏览器中访问该地址即可。按 Ctrl+C 停止；不会自动打开窗口。')
    let closingPromise = null
    async function close() {
      if (closingPromise) return closingPromise
      closingPromise = (async () => {
        try {
          await app.cancelAll()
          await vite?.close()
          if (server.listening) {
            server.closeIdleConnections?.()
            await new Promise(resolve => {
              const forceTimer = setTimeout(() => { server.closeAllConnections?.(); resolve() }, 1200)
              forceTimer.unref?.()
              server.close(() => { clearTimeout(forceTimer); resolve() })
            })
          }
        } finally {
          store.flush?.()
          if (enforceSingleWriter) store.releaseLock()
        }
      })()
      return closingPromise
    }
    const onProcessExit = () => {
      try { store.flush?.() } catch {}
      if (enforceSingleWriter) {
        try { store.releaseLock() } catch {}
      }
    }
    process.once('exit', onProcessExit)
    if (registerSignals) {
      process.once('SIGINT', () => close().then(() => process.exit(0)))
      process.once('SIGTERM', () => close().then(() => process.exit(0)))
    }
    return { server, app, address, close }
  } catch (error) {
    await vite?.close?.().catch(() => {})
    if (enforceSingleWriter) store.releaseLock()
    throw error
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer({ dev: process.argv.includes('--dev') }).catch(error => { console.error(error.code === 'EADDRINUSE' ? '端口已被占用，可在 .env 中修改 PORT 后重试。' : error.message); process.exitCode = 1 })
}
