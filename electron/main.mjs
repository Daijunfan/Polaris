import { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, screen, session, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_NAME } from '../lib/brand.js'
import { sanitizeFilename } from '../lib/formatting.js'
import { startServer } from '../server/index.mjs'
import { dataDirHash } from '../server/store.js'
import { createDesktopUpdater } from './updater.mjs'
import { isTrustedUpdateUrl } from '../lib/updater.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const preloadPath = path.join(__dirname, 'preload.cjs')
const iconPath = path.resolve(__dirname, '../build/icon.png')

app.setName('Polaris')

let mainWindow = null
let serverHandle = null
let serverAddress = ''
let quittingCleanly = false
let downloadHookRegistered = false
let updater = null
const allowedDownloadPaths = new Set()
const SAFE_LOCAL_EXPORT_URL_RE = /^\/api\/(?:exports|workbench\/reports)\/([\w-]+)$/
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function logDesktop(message, detail = '') {
  try {
    const logFile = path.join(app.getPath('userData'), 'polaris-desktop.log')
    try {
      const st = fs.statSync(logFile)
      if (st.size > 256 * 1024) fs.truncateSync(logFile, 0)
    } catch {}
    const line = `[${new Date().toISOString()}] ${message}${detail ? ' | ' + detail : ''}\n`
    fs.appendFileSync(logFile, line, 'utf8')
  } catch {}
}

function registerAllowedPath(filePath) {
  if (!filePath) return
  allowedDownloadPaths.add(filePath)
  if (allowedDownloadPaths.size > 200) {
    const oldest = allowedDownloadPaths.values().next().value
    if (oldest) allowedDownloadPaths.delete(oldest)
  }
}

async function pruneOpenCacheDir() {
  try {
    const root = path.join(app.getPath('temp'), 'polaris-open')
    const entries = await fsp.readdir(root, { withFileTypes: true }).catch(() => [])
    const cutoff = Date.now() - 24 * 60 * 60 * 1000
    for (const entry of entries) {
      const full = path.join(root, entry.name)
      const stat = await fsp.stat(full).catch(() => null)
      if (stat && stat.mtimeMs < cutoff) {
        await fsp.rm(full, { recursive: true, force: true }).catch(() => {})
      }
    }
  } catch {}
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    } else if (serverAddress) {
      createMainWindow()
    }
  })
}

function withTimeout(promise, ms, message) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms) }),
  ]).finally(() => clearTimeout(timer))
}

async function printHtmlToPdf(html, ctx = {}) {
  const signal = ctx?.signal || ctx?.options?.signal || null
  if (signal?.aborted) throw new Error('已取消导出')
  await app.whenReady()
  if (signal?.aborted) throw new Error('已取消导出')
  const tmpFile = path.join(app.getPath('temp'), `polaris-pdf-${randomUUID()}.html`)
  let pdfWin = null
  let rejectAbort = null
  const abortPromise = signal
    ? new Promise((_, reject) => {
        rejectAbort = () => {
          if (pdfWin && !pdfWin.isDestroyed()) pdfWin.destroy()
          reject(new Error('已取消导出'))
        }
        signal.addEventListener('abort', rejectAbort, { once: true })
      })
    : null
  abortPromise?.catch(() => {})
  const raceAbort = p => (abortPromise ? Promise.race([p, abortPromise]) : p)
  try {
    await raceAbort(fsp.writeFile(tmpFile, String(html || ''), 'utf8'))
    if (signal?.aborted) throw new Error('已取消导出')
    pdfWin = new BrowserWindow({
      width: 960,
      height: 1280,
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    await raceAbort(withTimeout(pdfWin.loadFile(tmpFile), 15000, 'PDF 页面加载超时'))
    await raceAbort(withTimeout(pdfWin.webContents.executeJavaScript('document.fonts?.ready?.then(() => true) ?? true').catch(() => {}), 5000, 'PDF 字体就绪超时')).catch(() => {})
    if (signal?.aborted) throw new Error('已取消导出')
    await raceAbort(new Promise(resolve => setTimeout(resolve, 60)))
    const buffer = await raceAbort(withTimeout(
      pdfWin.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        preferCSSPageSize: true,
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
      }),
      25000,
      'PDF 渲染超时',
    ))
    return buffer
  } finally {
    if (signal && rejectAbort) signal.removeEventListener('abort', rejectAbort)
    if (pdfWin && !pdfWin.isDestroyed()) pdfWin.destroy()
    await fsp.rm(tmpFile, { force: true }).catch(() => {})
  }
}

globalThis.__polarisPrintHtmlToPdf = printHtmlToPdf

function setupMenu() {
  const isMac = process.platform === 'darwin'
  const openSettingsItem = {
    label: '模型与接口设置…',
    accelerator: 'CmdOrCtrl+,',
    click: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('polaris:open-settings')
      }
    },
  }
  const checkUpdateItem = {
    label: '检查更新…',
    click: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('polaris:open-updates')
      }
      void updater?.check({ silent: false })
    },
  }
  const newChatItem = {
    label: '新建对话',
    accelerator: 'CmdOrCtrl+N',
    click: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('polaris:new-chat')
      }
    },
  }
  const editMenu = {
    label: '编辑',
    submenu: [
      { role: 'undo', label: '撤销' },
      { role: 'redo', label: '重做' },
      { type: 'separator' },
      { role: 'cut', label: '剪切' },
      { role: 'copy', label: '复制' },
      { role: 'paste', label: '粘贴' },
      ...(isMac ? [{ role: 'pasteAndMatchStyle', label: '粘贴并匹配样式' }] : []),
      { role: 'selectAll', label: '全选' },
    ],
  }
  const template = [
    ...(isMac
      ? [{
          label: 'Polaris',
          submenu: [
            { role: 'about', label: `关于 ${APP_NAME} Polaris` },
            checkUpdateItem,
            { type: 'separator' },
            newChatItem,
            openSettingsItem,
            checkUpdateItem,
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide', label: '隐藏 Polaris' },
            { role: 'hideOthers', label: '隐藏其他' },
            { role: 'unhide', label: '全部显示' },
            { type: 'separator' },
            { role: 'quit', label: '退出 Polaris' },
          ],
        }]
      : [{
          label: '文件',
          submenu: [
            newChatItem,
            openSettingsItem,
            checkUpdateItem,
            { type: 'separator' },
            { role: 'quit', label: '退出' },
          ],
        }]),
    editMenu,
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '刷新' },
        { role: 'forceReload', label: '强制刷新' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '切换全屏' },
      ],
    },
    { role: 'windowMenu', label: '窗口' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function setupDownloads() {
  if (downloadHookRegistered) return
  downloadHookRegistered = true
  session.defaultSession.on('will-download', (_event, item) => {
    const filename = item.getFilename() || 'polaris-export'
    const defaultPath = path.join(app.getPath('downloads'), filename)
    item.setSaveDialogOptions({
      title: '保存导出文件',
      defaultPath,
    })
    item.once('done', (_doneEvent, state) => {
      if (state === 'completed') {
        const savedPath = item.getSavePath()
        if (savedPath) {
          registerAllowedPath(savedPath)
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('polaris:download-done', {
              filename: path.basename(savedPath),
              savedPath,
            })
          }
        }
      } else if (state === 'interrupted') {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('polaris:download-failed', {
            filename,
            reason: '文件下载中断，请重试',
          })
        }
      }
    })
  })
}

async function probeExistingPolaris(url, expectedDirHash) {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) })
    if (!res.ok) return false
    const body = await res.json().catch(() => null)
    if (!body?.ok || body.name !== APP_NAME) return false
    if (body.data_dir_hash && expectedDirHash && body.data_dir_hash !== expectedDirHash) return false
    return true
  } catch {
    return false
  }
}

async function bootEmbeddedServer({ preferOwn = false } = {}) {
  const preferredPort = Number(process.env.PORT || 3210)
  const expectedHash = dataDirHash()
  let lastError = null
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const started = await startServer({ port: preferredPort, registerSignals: false })
      logDesktop('bootEmbeddedServer started', started.address)
      return started
    } catch (error) {
      lastError = error
      logDesktop('bootEmbeddedServer attempt failed', `attempt=${attempt + 1} code=${error?.code || ''} msg=${error?.message || error}`)
      if (error?.code === 'DATA_DIR_LOCKED') {
        const candidateUrls = [
          error.owner?.address,
          preferredPort ? `http://127.0.0.1:${preferredPort}` : null,
        ].filter(Boolean)
        if (!preferOwn && attempt >= 1) {
          for (const candidate of candidateUrls) {
            if (await probeExistingPolaris(candidate, expectedHash)) {
              await sleep(220)
              if (await probeExistingPolaris(candidate, expectedHash)) {
                logDesktop('bootEmbeddedServer reused existing server', candidate)
                return { address: candidate, reused: true, close: async () => {} }
              }
            }
          }
        }
        await sleep(350)
        continue
      }
      if (error?.code === 'EADDRINUSE' && preferredPort !== 0) {
        const candidate = `http://127.0.0.1:${preferredPort}`
        if (!preferOwn && await probeExistingPolaris(candidate, expectedHash)) {
          await sleep(220)
          if (await probeExistingPolaris(candidate, expectedHash)) {
            logDesktop('bootEmbeddedServer reused port server', candidate)
            return { address: candidate, reused: true, close: async () => {} }
          }
        }
        const ephemeral = await startServer({ port: 0, registerSignals: false })
        logDesktop('bootEmbeddedServer started ephemeral port', ephemeral.address)
        return ephemeral
      }
      throw error
    }
  }
  throw lastError || new Error('无法启动本地北极星服务')
}

async function loadMainWindowWithRetry(win, { onStart, onEnd } = {}) {
  let lastError = null
  onStart?.()
  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      if (win.isDestroyed()) return
      try {
        await win.loadURL(serverAddress)
        logDesktop('loadURL succeeded', `${serverAddress} (attempt ${attempt + 1})`)
        return
      } catch (error) {
        if (win.isDestroyed()) return
        // ERR_ABORTED (-3) happens on harmless navigation superseding (e.g. reload/redirect).
        if (error?.code === 'ERR_ABORTED' || error?.errno === -3) return
        lastError = error
        logDesktop('loadURL failed', `attempt=${attempt + 1} code=${error?.code || ''} msg=${error?.message || error}`)
        if (serverHandle?.reused) {
          try {
            serverHandle = await bootEmbeddedServer({ preferOwn: true })
            serverAddress = serverHandle.address
          } catch (rebootErr) {
            logDesktop('reboot after reused server failure failed', String(rebootErr?.message || rebootErr))
          }
        }
        await sleep(350 * (attempt + 1))
      }
    }
  } finally {
    onEnd?.()
  }
  if (win.isDestroyed()) return
  const detail = String(lastError?.message || lastError || '无法加载本地界面')
  const { response } = await dialog.showMessageBox(win, {
    type: 'error',
    title: '北极星 Polaris 界面加载失败',
    message: '北极星 Polaris 界面加载失败',
    detail: `${detail}\n\n若本地代理或旧进程阻塞了 127.0.0.1 连接，可点击“重试加载”自动恢复。`,
    buttons: ['重试加载', '退出'],
    defaultId: 0,
    cancelId: 1,
  })
  if (response === 0 && !win.isDestroyed()) {
    try {
      if (serverHandle?.reused) {
        serverHandle = await bootEmbeddedServer({ preferOwn: true })
        serverAddress = serverHandle.address
      }
    } catch {}
    await loadMainWindowWithRetry(win, { onStart, onEnd })
  } else if (!win.isDestroyed()) {
    app.quit()
  }
}

function loadWindowBounds() {
  try {
    const raw = fs.readFileSync(path.join(app.getPath('userData'), 'window-bounds.json'), 'utf8')
    const saved = JSON.parse(raw)
    if (!Number.isFinite(saved?.width) || !Number.isFinite(saved?.height)) return null
    const displays = screen.getAllDisplays()
    const visible = displays.some(d => {
      const b = d.workArea
      return saved.x + 80 >= b.x && saved.x <= b.x + b.width - 80 && saved.y >= b.y - 20 && saved.y <= b.y + b.height - 80
    })
    return visible ? saved : { width: saved.width, height: saved.height, maximized: Boolean(saved.maximized) }
  } catch {
    return null
  }
}

function saveWindowBounds(win) {
  if (!win || win.isDestroyed()) return
  try {
    const maximized = win.isMaximized()
    const bounds = maximized ? win.getNormalBounds() : win.getBounds()
    fs.writeFileSync(path.join(app.getPath('userData'), 'window-bounds.json'), JSON.stringify({ ...bounds, maximized }), 'utf8')
  } catch {}
}

function createMainWindow() {
  const workArea = screen.getPrimaryDisplay()?.workAreaSize || { width: 1440, height: 900 }
  const defaultWidth = Math.min(1360, Math.max(640, workArea.width - 32))
  const defaultHeight = Math.min(880, Math.max(520, workArea.height - 32))
  const minWidth = Math.min(760, Math.max(560, workArea.width))
  const minHeight = Math.min(560, Math.max(460, workArea.height))
  const savedBounds = loadWindowBounds()
  const width = Math.max(minWidth, Math.min(workArea.width, savedBounds?.width || defaultWidth))
  const height = Math.max(minHeight, Math.min(workArea.height, savedBounds?.height || defaultHeight))

  const win = new BrowserWindow({
    title: `${APP_NAME} Polaris`,
    width,
    height,
    ...(Number.isFinite(savedBounds?.x) && Number.isFinite(savedBounds?.y) ? { x: savedBounds.x, y: savedBounds.y } : {}),
    minWidth,
    minHeight,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#090b16' : '#f3f6ff',
    show: false,
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  if (savedBounds?.maximized) win.maximize()
  let boundsTimer = null
  const scheduleSaveBounds = () => {
    clearTimeout(boundsTimer)
    boundsTimer = setTimeout(() => saveWindowBounds(win), 300)
  }
  win.on('resize', scheduleSaveBounds)
  win.on('move', scheduleSaveBounds)
  win.on('close', () => { clearTimeout(boundsTimer); saveWindowBounds(win) })

  // Native right-click context menu for Copy / Cut / Paste / Select All / Link open
  win.webContents.on('context-menu', (_event, params) => {
    const items = []
    if (params.isEditable) {
      items.push(
        { role: 'undo', label: '撤销', enabled: params.editFlags.canUndo },
        { role: 'redo', label: '重做', enabled: params.editFlags.canRedo },
        { type: 'separator' },
        { role: 'cut', label: '剪切', enabled: params.editFlags.canCut },
        { role: 'copy', label: '复制', enabled: params.editFlags.canCopy },
        { role: 'paste', label: '粘贴', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', label: '全选', enabled: params.editFlags.canSelectAll },
      )
    } else {
      if (params.selectionText?.trim()) {
        items.push({ role: 'copy', label: '复制' })
      }
      if (params.linkURL && /^(?:https?|mailto):/i.test(params.linkURL) && !params.linkURL.startsWith(serverAddress)) {
        if (items.length) items.push({ type: 'separator' })
        items.push(
          { label: '在默认浏览器中打开链接', click: () => shell.openExternal(params.linkURL).catch(() => {}) },
          { label: '复制链接地址', click: () => clipboard.writeText(params.linkURL) },
        )
      }
      if (params.selectionText?.trim()) {
        items.push({ type: 'separator' }, { role: 'selectAll', label: '全选' })
      }
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win })
  })

  let shown = false
  let revealTimer = null
  const reveal = () => {
    if (revealTimer) {
      clearTimeout(revealTimer)
      revealTimer = null
    }
    if (!shown && !win.isDestroyed()) {
      shown = true
      win.show()
    }
  }
  win.once('ready-to-show', reveal)
  revealTimer = setTimeout(reveal, 3000)

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(?:https?|mailto):/i.test(url) && !url.startsWith(serverAddress)) {
      shell.openExternal(url).catch(() => {})
    }
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(serverAddress)) {
      event.preventDefault()
      if (/^(?:https?|mailto):/i.test(url)) {
        shell.openExternal(url).catch(() => {})
      }
    }
  })

  let initialLoading = false
  let failReloads = 0
  let failReloadTimer = null
  const clearFailReloadTimer = () => {
    if (failReloadTimer) {
      clearTimeout(failReloadTimer)
      failReloadTimer = null
    }
  }

  win.on('closed', () => {
    if (revealTimer) {
      clearTimeout(revealTimer)
      revealTimer = null
    }
    clearFailReloadTimer()
    if (mainWindow === win) mainWindow = null
  })

  win.webContents.on('did-finish-load', () => {
    failReloads = 0
    clearFailReloadTimer()
  })

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || win.isDestroyed() || initialLoading) return
    logDesktop('did-fail-load', `code=${errorCode} desc=${errorDescription} url=${validatedURL}`)
    if (failReloads < 3 && serverAddress) {
      failReloads += 1
      clearFailReloadTimer()
      failReloadTimer = setTimeout(() => {
        failReloadTimer = null
        if (!win.isDestroyed() && !initialLoading) win.loadURL(serverAddress).catch(() => {})
      }, 400 * failReloads)
    }
  })

  mainWindow = win
  void loadMainWindowWithRetry(win, {
    onStart: () => {
      initialLoading = true
      clearFailReloadTimer()
    },
    onEnd: () => {
      initialLoading = false
    },
  })
  return win
}

ipcMain.handle('polaris:show-in-folder', (_event, filePath) => {
  if (typeof filePath !== 'string' || !allowedDownloadPaths.has(filePath) || !fs.existsSync(filePath)) {
    return false
  }
  shell.showItemInFolder(filePath)
  return true
})

ipcMain.handle('polaris:open-path', async (_event, filePath) => {
  if (typeof filePath !== 'string' || !allowedDownloadPaths.has(filePath) || !fs.existsSync(filePath)) {
    return { ok: false, error: '文件不存在或已被移除' }
  }
  const openError = await shell.openPath(filePath)
  return openError ? { ok: false, error: openError } : { ok: true, filePath }
})

ipcMain.handle('polaris:open-export', async (_event, payload = {}) => {
  if (!serverAddress) return { ok: false, error: '本地服务尚未就绪，请稍后重试' }
  const url = typeof payload?.url === 'string' ? payload.url.trim() : ''
  const match = url.match(SAFE_LOCAL_EXPORT_URL_RE)
  if (!match) return { ok: false, error: '不支持打开该文件路径' }
  const exportId = match[1]
  try {
    const response = await fetch(`${serverAddress}${url}`, { signal: AbortSignal.timeout(45000) })
    if (!response.ok) {
      const errBody = await response.json().catch(() => null)
      return { ok: false, error: errBody?.error || '文件暂时无法打开，请重试' }
    }
    const headerName = response.headers.get('x-export-filename')
    let decodedHeaderName = ''
    if (headerName) {
      try { decodedHeaderName = decodeURIComponent(headerName) } catch {}
    }
    const cleanName = sanitizeFilename(decodedHeaderName || payload?.filename || '北极星导出', '北极星导出')
    const buffer = Buffer.from(await response.arrayBuffer())
    const openDir = path.join(app.getPath('temp'), 'polaris-open', exportId)
    await fsp.mkdir(openDir, { recursive: true })
    let targetPath = path.join(openDir, cleanName)
    let needsWrite = true
    try {
      const existing = await fsp.stat(targetPath)
      if (existing.isFile() && existing.size === buffer.length) needsWrite = false
    } catch {}
    if (needsWrite) {
      try {
        await fsp.writeFile(targetPath, buffer)
      } catch {
        const fallbackDir = path.join(openDir, String(Date.now()))
        await fsp.mkdir(fallbackDir, { recursive: true })
        targetPath = path.join(fallbackDir, cleanName)
        await fsp.writeFile(targetPath, buffer)
      }
    }
    registerAllowedPath(targetPath)
    const openError = await shell.openPath(targetPath)
    if (openError) return { ok: false, error: `无法打开文件：${openError}` }
    return { ok: true, filePath: targetPath, filename: cleanName }
  } catch (error) {
    return { ok: false, error: error?.message || '打开文件失败，请重试' }
  }
})

ipcMain.handle('polaris:update-state', () => updater?.getState() || null)
ipcMain.handle('polaris:update-check', () => updater?.check({ silent: false }) || null)
ipcMain.handle('polaris:update-apply', () => updater?.apply() || null)
ipcMain.handle('polaris:update-prefs', (_event, prefs) => updater?.savePrefs(prefs || {}) || null)
ipcMain.handle('polaris:open-external', async (_event, url) => {
  if (typeof url !== 'string' || !isTrustedUpdateUrl(url, { allowLocalhost: Boolean(process.env.POLARIS_UPDATE_FEED_URL) })) {
    return false
  }
  await shell.openExternal(url)
  return true
})

if (gotLock) {
  app.whenReady().then(async () => {
    try {
      // Renderer only connects to localhost (127.0.0.1); bypass system proxy so Clash/V2Ray/corporate proxies never block UI boot.
      await session.defaultSession.setProxy({ mode: 'direct' }).catch(() => {})
      // Clear stale HTTP cache across app upgrades so hashed JS chunks never mismatch cached index.html.
      await session.defaultSession.clearCache().catch(() => {})
      const updateSession = session.fromPartition('polaris-updater')
      updater = createDesktopUpdater({
        app,
        getMainWindow: () => mainWindow,
        logDesktop,
        fetchImpl: (url, opts) => updateSession.fetch(url, opts),
      })
      globalThis.__polarisDesktopUpdater = updater
      setupMenu()
      setupDownloads()
      void pruneOpenCacheDir()
      serverHandle = await bootEmbeddedServer()
      serverAddress = serverHandle.address
      createMainWindow()
      updater.start()
    } catch (error) {
      logDesktop('startup fatal error', String(error?.stack || error?.message || error))
      dialog.showErrorBox('北极星 Polaris 启动失败', String(error?.message || error || '未知错误'))
      app.quit()
    }
  })

  app.on('activate', () => {
    if ((!mainWindow || mainWindow.isDestroyed()) && serverAddress) {
      createMainWindow()
    } else if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })

  app.on('before-quit', event => {
    updater?.stop()
    if (serverHandle && !quittingCleanly) {
      event.preventDefault()
      quittingCleanly = true
      withTimeout(Promise.resolve(serverHandle.close()), 4000, 'shutdown timeout')
        .catch(() => {})
        .finally(() => {
          serverHandle = null
          app.quit()
        })
    }
  })
}
