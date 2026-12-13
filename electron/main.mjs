import { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, screen, session, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_NAME } from '../lib/brand.js'
import { sanitizeFilename } from '../lib/formatting.js'
import { startServer } from '../server/index.mjs'
import { dataDirHash } from '../server/store.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const preloadPath = path.join(__dirname, 'preload.cjs')
const iconPath = path.resolve(__dirname, '../build/icon.png')

app.setName('Polaris')

let mainWindow = null
let serverHandle = null
let serverAddress = ''
let quittingCleanly = false
let downloadHookRegistered = false
const allowedDownloadPaths = new Set()
const SAFE_LOCAL_EXPORT_URL_RE = /^\/api\/(?:exports|workbench\/reports)\/([\w-]+)$/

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
  const template = [
    ...(isMac
      ? [{
          label: 'Polaris',
          submenu: [
            { role: 'about', label: `关于 ${APP_NAME} Polaris` },
            { type: 'separator' },
            openSettingsItem,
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
            openSettingsItem,
            { type: 'separator' },
            { role: 'quit', label: '退出' },
          ],
        }]),
    { role: 'editMenu', label: '编辑' },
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

async function bootEmbeddedServer() {
  const preferredPort = Number(process.env.PORT || 3210)
  const expectedHash = dataDirHash()
  try {
    return await startServer({ port: preferredPort, registerSignals: false })
  } catch (error) {
    if (error?.code === 'DATA_DIR_LOCKED') {
      const candidateUrls = [
        error.owner?.address,
        preferredPort ? `http://127.0.0.1:${preferredPort}` : null,
      ].filter(Boolean)
      for (const candidate of candidateUrls) {
        if (await probeExistingPolaris(candidate, expectedHash)) {
          return { address: candidate, reused: true, close: async () => {} }
        }
      }
      throw error
    }
    if (error?.code === 'EADDRINUSE' && preferredPort !== 0) {
      const candidate = `http://127.0.0.1:${preferredPort}`
      if (await probeExistingPolaris(candidate, expectedHash)) {
        return { address: candidate, reused: true, close: async () => {} }
      }
      return startServer({ port: 0, registerSignals: false })
    }
    throw error
  }
}

function createMainWindow() {
  const workArea = screen.getPrimaryDisplay()?.workAreaSize || { width: 1440, height: 900 }
  const width = Math.min(1360, Math.max(640, workArea.width - 32))
  const height = Math.min(880, Math.max(520, workArea.height - 32))
  const minWidth = Math.min(760, Math.max(560, workArea.width))
  const minHeight = Math.min(560, Math.max(460, workArea.height))

  const win = new BrowserWindow({
    title: `${APP_NAME} Polaris`,
    width,
    height,
    minWidth,
    minHeight,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b1220' : '#f8fafc',
    show: false,
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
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

  win.on('closed', () => {
    if (revealTimer) {
      clearTimeout(revealTimer)
      revealTimer = null
    }
    if (mainWindow === win) mainWindow = null
  })

  mainWindow = win
  win.loadURL(serverAddress).catch(error => {
    if (!win.isDestroyed()) {
      dialog.showErrorBox('北极星 Polaris 界面加载失败', String(error?.message || error || '无法加载本地界面'))
    }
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
    const response = await fetch(`${serverAddress}${url}`, { signal: AbortSignal.timeout(15000) })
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

if (gotLock) {
  app.whenReady().then(async () => {
    try {
      setupMenu()
      setupDownloads()
      void pruneOpenCacheDir()
      serverHandle = await bootEmbeddedServer()
      serverAddress = serverHandle.address
      createMainWindow()
    } catch (error) {
      dialog.showErrorBox('北极星 Polaris 启动失败', String(error?.message || error || '未知错误'))
      app.quit()
    }
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && serverAddress) {
      createMainWindow()
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })

  app.on('before-quit', event => {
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
