import { spawn, execFile } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { sanitizeFilename } from '../lib/formatting.js'
import {
  DEFAULT_UPDATE_FEED_URL,
  UPDATE_RELEASES_PAGE,
  checkLatestRelease,
  isTrustedUpdateUrl,
  normalizeUpdatePrefs,
  normalizeVersion,
} from '../lib/updater.js'

const execFileAsync = promisify(execFile)

function resolveMacAppBundlePath(execPath) {
  const match = String(execPath || '').match(/^(.*?\.app)\/Contents\/MacOS\//i)
  if (match && match[1] && fs.existsSync(match[1])) return match[1]
  if (fs.existsSync('/Applications/Polaris.app')) return '/Applications/Polaris.app'
  return ''
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

function psSingleQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

export function createDesktopUpdater({ app, getMainWindow, logDesktop = () => {}, onBeforeInstallQuit = null, fetchImpl = null }) {
  const currentVersion = normalizeVersion(app.getVersion())
  const prefsFile = path.join(app.getPath('userData'), 'update-prefs.json')
  async function updateFetch(url, options) {
    if (typeof fetchImpl === 'function') {
      try {
        return await fetchImpl(url, options)
      } catch (err) {
        logDesktop('updater:fetch-fallback', String(err?.message || err))
      }
    }
    return globalThis.fetch(url, options)
  }
  let prefs = normalizeUpdatePrefs()
  try {
    if (fs.existsSync(prefsFile)) {
      prefs = normalizeUpdatePrefs(JSON.parse(fs.readFileSync(prefsFile, 'utf8')))
    }
  } catch {}

  let state = {
    status: 'idle', // idle | checking | available | up-to-date | downloading | installing | error
    available: false,
    supported: process.platform === 'darwin' || process.platform === 'win32',
    platform: process.platform,
    arch: process.arch,
    currentVersion,
    latestVersion: currentVersion,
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
    prefs,
  }

  let startupTimer = null
  let periodicTimer = null
  let activeCheckPromise = null
  let applying = false

  function broadcast() {
    const win = getMainWindow?.()
    if (win && !win.isDestroyed()) {
      try { win.webContents.send('polaris:update-status', state) } catch {}
    }
  }

  function setState(patch) {
    state = { ...state, ...patch, prefs }
    broadcast()
    return state
  }

  async function savePrefs(nextInput) {
    prefs = normalizeUpdatePrefs({ ...prefs, ...nextInput })
    try {
      await fsp.mkdir(path.dirname(prefsFile), { recursive: true })
      await fsp.writeFile(prefsFile, JSON.stringify(prefs, null, 2), 'utf8')
    } catch {}
    reschedule()
    return setState({ prefs })
  }

  function reschedule() {
    if (periodicTimer) { clearInterval(periodicTimer); periodicTimer = null }
    if (!prefs.autoCheck) return
    const ms = Math.max(1, prefs.intervalHours) * 60 * 60 * 1000
    periodicTimer = setInterval(() => {
      void check({ silent: true })
    }, ms)
    periodicTimer.unref?.()
  }

  async function check({ silent = false } = {}) {
    if (applying) return state
    if (activeCheckPromise) return activeCheckPromise
    if (!silent) setState({ status: 'checking', error: '' })
    activeCheckPromise = (async () => {
      try {
        const result = await checkLatestRelease({
          currentVersion,
          platform: process.platform,
          arch: process.arch,
          feedUrl: process.env.POLARIS_UPDATE_FEED_URL || DEFAULT_UPDATE_FEED_URL,
          fetchImpl: updateFetch,
        })
        logDesktop('updater:check', `current=${currentVersion} latest=${result.latestVersion} available=${result.available} asset=${result.asset?.name || 'none'}`)
        return setState({
          ...result,
          progress: 0,
          downloadedBytes: 0,
          totalBytes: result.asset?.size || 0,
        })
      } catch (err) {
        const msg = err?.message || '检查更新失败，请稍后重试'
        logDesktop('updater:check-error', msg)
        if (silent && state.status !== 'idle') return state
        return setState({
          status: 'error',
          checkedAt: new Date().toISOString(),
          error: msg,
        })
      } finally {
        activeCheckPromise = null
      }
    })()
    return activeCheckPromise
  }

  async function downloadAsset(asset) {
    const allowLocalhost = Boolean(process.env.POLARIS_UPDATE_FEED_URL)
    if (!asset?.url || !isTrustedUpdateUrl(asset.url, { allowLocalhost })) {
      throw new Error('更新包下载地址无效或不受信任')
    }
    const updateDir = path.join(app.getPath('temp'), 'polaris-update')
    await fsp.rm(updateDir, { recursive: true, force: true }).catch(() => {})
    await fsp.mkdir(updateDir, { recursive: true })
    const fileName = sanitizeFilename(asset.name || 'Polaris-update', 'Polaris-update')
    const destPath = path.join(updateDir, fileName)

    setState({
      status: 'downloading',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: asset.size || 0,
      error: '',
    })

    let totalBytes = asset.size || 0
    let downloadedBytes = 0
    let lastEmit = 0
    const maxAttempts = 4
    let lastErr = null

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const headers = { 'User-Agent': `Polaris-Desktop/${currentVersion}` }
      if (downloadedBytes > 0) {
        headers.Range = `bytes=${downloadedBytes}-`
      }
      let out = null
      try {
        const response = await updateFetch(asset.url, {
          headers,
          redirect: 'follow',
          signal: AbortSignal.timeout(10 * 60 * 1000),
        })
        if (!response.ok || !response.body) {
          throw new Error(`下载更新包失败（HTTP ${response.status}）`)
        }
        if (!isTrustedUpdateUrl(response.url || asset.url, { allowLocalhost })) {
          throw new Error('更新包重定向目标不受信任')
        }
        const isPartial = response.status === 206 && downloadedBytes > 0
        if (!isPartial) {
          downloadedBytes = 0
          const headerLen = Number(response.headers.get('content-length') || 0)
          if (headerLen > 0) totalBytes = headerLen
        } else if (!totalBytes) {
          const contentRange = response.headers.get('content-range') || ''
          const m = contentRange.match(/\/(\d+)$/)
          if (m) totalBytes = Number(m[1])
        }

        out = fs.createWriteStream(destPath, { flags: isPartial ? 'a' : 'w' })
        const reader = response.body.getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          const buf = Buffer.from(value)
          downloadedBytes += buf.length
          if (!out.write(buf)) {
            await new Promise(resolve => out.once('drain', resolve))
          }
          const now = Date.now()
          if (now - lastEmit >= 120 || (totalBytes > 0 && downloadedBytes >= totalBytes)) {
            lastEmit = now
            const progress = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0
            setState({ status: 'downloading', progress, downloadedBytes, totalBytes })
          }
        }
        await new Promise((resolve, reject) => {
          out.end(err => (err ? reject(err) : resolve()))
        })
        out = null

        const st = await fsp.stat(destPath)
        if (asset.size > 0 && st.size < asset.size - 4096 && attempt < maxAttempts) {
          downloadedBytes = st.size
          logDesktop('updater:download-resume', `attempt=${attempt} bytes=${st.size}/${asset.size}`)
          await new Promise(r => setTimeout(r, 1200 * attempt))
          continue
        }
        lastErr = null
        break
      } catch (err) {
        if (out) {
          try { out.destroy() } catch {}
        }
        lastErr = err
        const partialStat = await fsp.stat(destPath).catch(() => null)
        downloadedBytes = partialStat?.size || 0
        logDesktop('updater:download-retry', `attempt=${attempt}/${maxAttempts} bytes=${downloadedBytes} err=${err?.message || err}`)
        if (attempt >= maxAttempts) {
          await fsp.rm(destPath, { force: true }).catch(() => {})
          throw err
        }
        await new Promise(r => setTimeout(r, 1500 * attempt))
      }
    }
    if (lastErr) throw lastErr

    const st = await fsp.stat(destPath)
    if (st.size < 512 * 1024) {
      throw new Error('下载的安装包体积异常，已中止安装')
    }
    if (asset.size > 0 && Math.abs(st.size - asset.size) > 4096) {
      throw new Error('下载的安装包校验不完整，请重试')
    }
    setState({ status: 'downloading', progress: 100, downloadedBytes: st.size, totalBytes: st.size })
    return { destPath, updateDir }
  }

  async function installMacDmg(dmgPath, updateDir) {
    const targetApp = resolveMacAppBundlePath(process.execPath)
    if (!targetApp) {
      throw new Error('未找到可替换的 Polaris.app 安装位置，请手动打开下载页更新')
    }
    const mountDir = path.join(updateDir, 'mount')
    await fsp.mkdir(mountDir, { recursive: true })
    await execFileAsync('/usr/bin/hdiutil', ['attach', dmgPath, '-nobrowse', '-readonly', '-mountpoint', mountDir], {
      timeout: 60000,
    })

    const entries = await fsp.readdir(mountDir)
    const appEntry = entries.find(name => name.endsWith('.app'))
    if (!appEntry) {
      await execFileAsync('/usr/bin/hdiutil', ['detach', mountDir, '-force']).catch(() => {})
      throw new Error('安装包镜像中未找到 Polaris.app')
    }
    const sourceApp = path.join(mountDir, appEntry)
    const scriptPath = path.join(updateDir, 'apply-update.sh')
    const logPath = path.join(app.getPath('userData'), 'polaris-update.log')
    const openFlag = process.env.POLARIS_UPDATE_RELAUNCH_BG === '1' ? '-g ' : ''
    const script = `#!/bin/sh
set -e
PID=${process.pid}
SRC=${shellQuote(sourceApp)}
DST=${shellQuote(targetApp)}
MNT=${shellQuote(mountDir)}
DIR=${shellQuote(updateDir)}
LOG=${shellQuote(logPath)}
echo "[$(date -u +%FT%TZ)] updater started pid=$PID dst=$DST" >> "$LOG"
i=0
while kill -0 "$PID" 2>/dev/null && [ "$i" -lt 100 ]; do
  sleep 0.25
  i=$((i+1))
done
STAGING="$DST.updating"
BACKUP="$DST.backup"
rm -rf "$STAGING" "$BACKUP"
/usr/bin/ditto "$SRC" "$STAGING"
if [ -d "$DST" ]; then
  mv "$DST" "$BACKUP"
fi
if mv "$STAGING" "$DST"; then
  rm -rf "$BACKUP"
  echo "[$(date -u +%FT%TZ)] swapped successfully" >> "$LOG"
else
  if [ -d "$BACKUP" ]; then mv "$BACKUP" "$DST"; fi
  echo "[$(date -u +%FT%TZ)] swap failed, restored backup" >> "$LOG"
  exit 1
fi
/usr/bin/hdiutil detach "$MNT" -quiet -force >/dev/null 2>&1 || true
rm -rf "$DIR" >/dev/null 2>&1 || true
env -u ELECTRON_RUN_AS_NODE /usr/bin/open ${openFlag}-a "$DST" >> "$LOG" 2>&1 || true
`
    await fsp.writeFile(scriptPath, script, { mode: 0o755 })
    const child = spawn('/bin/sh', [scriptPath], {
      detached: true,
      stdio: 'ignore',
    })
    child.unref()
  }

  async function installWindowsExe(exePath, updateDir) {
    const appExe = process.execPath
    const installDir = path.dirname(appExe)
    const isPackagedExe = /polaris\.exe$/i.test(path.basename(appExe))
    const logPath = path.join(app.getPath('userData'), 'polaris-update.log')
    if (!isPackagedExe) {
      const child = spawn(exePath, ['/S'], { detached: true, stdio: 'ignore', windowsHide: true })
      child.unref()
      return
    }
    const scriptPath = path.join(updateDir, 'apply-update.ps1')
    const lines = [
      "$ErrorActionPreference = 'Continue'",
      `$pidToWait = ${process.pid}`,
      `$exePath = ${psSingleQuote(exePath)}`,
      `$appPath = ${psSingleQuote(appExe)}`,
      `$instDir = ${psSingleQuote(installDir)}`,
      `$logPath = ${psSingleQuote(logPath)}`,
      `$updateDir = ${psSingleQuote(updateDir)}`,
      "Add-Content -Path $logPath -Encoding UTF8 -Value \"[$(Get-Date -Format 's')] updater started pid=$pidToWait inst=$instDir\"",
      'for ($i = 0; $i -lt 60; $i++) {',
      '  if (-not (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue)) { break }',
      '  Start-Sleep -Milliseconds 500',
      '}',
      "Add-Content -Path $logPath -Encoding UTF8 -Value \"[$(Get-Date -Format 's')] launching silent NSIS installer\"",
      '$proc = Start-Process -FilePath $exePath -ArgumentList "/S /D=$instDir" -Wait -PassThru',
      "Add-Content -Path $logPath -Encoding UTF8 -Value \"[$(Get-Date -Format 's')] installer exited code=$($proc.ExitCode)\"",
      'if (Test-Path $appPath) {',
      "  Add-Content -Path $logPath -Encoding UTF8 -Value \"[$(Get-Date -Format 's')] relaunching $appPath\"",
      '  Start-Process -FilePath $appPath',
      '}',
      'Remove-Item -Path $exePath -Force -ErrorAction SilentlyContinue',
    ]
    await fsp.writeFile(scriptPath, `\uFEFF${lines.join('\r\n')}\r\n`, 'utf8')
    const systemRoot = process.env.SystemRoot || 'C:\\Windows'
    const psExe = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const wscriptExe = path.join(systemRoot, 'System32', 'wscript.exe')
    const vbsPath = path.join(updateDir, 'launch-update.vbs')
    const vbsQuote = v => String(v).replace(/"/g, '""')
    const vbsCmd = `""${vbsQuote(psExe)}"" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""${vbsQuote(scriptPath)}""`
    const vbsCode = `CreateObject("WScript.Shell").Run "${vbsCmd}", 0, False\r\n`
    await fsp.writeFile(vbsPath, vbsCode, 'utf8')
    const child = spawn(wscriptExe, ['//B', '//Nologo', vbsPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.on('error', err => logDesktop('updater:win-launch-error', String(err?.message || err)))
    child.unref()
  }

  async function apply() {
    if (applying) return state
    applying = true
    try {
      if (!state.available || !state.asset) {
        const refreshed = await check({ silent: false })
        if (!refreshed.available || !refreshed.asset) {
          applying = false
          return setState({
            status: refreshed.available ? 'error' : 'up-to-date',
            error: refreshed.available ? '未找到适配当前系统的安装包，请点击「手动下载」' : '',
          })
        }
      }
      const { destPath, updateDir } = await downloadAsset(state.asset)
      setState({ status: 'installing', progress: 100, error: '' })
      logDesktop('updater:installing', destPath)
      if (process.platform === 'darwin') {
        await installMacDmg(destPath, updateDir)
      } else if (process.platform === 'win32') {
        await installWindowsExe(destPath, updateDir)
      } else {
        throw new Error('当前平台请前往发布页手动下载更新')
      }
      setTimeout(() => {
        try { onBeforeInstallQuit?.() } catch {}
        app.quit()
      }, 320)
      return state
    } catch (err) {
      const msg = err?.message || '一键更新失败，可重试或前往发布页手动下载'
      logDesktop('updater:apply-error', msg)
      applying = false
      return setState({ status: 'error', error: msg })
    }
  }

  function start() {
    reschedule()
    if (prefs.autoCheck) {
      const delayMs = Number(process.env.POLARIS_UPDATE_STARTUP_DELAY_MS || 8000)
      startupTimer = setTimeout(() => {
        startupTimer = null
        void check({ silent: true })
      }, Math.max(500, delayMs))
      startupTimer.unref?.()
    }
  }

  function stop() {
    if (startupTimer) { clearTimeout(startupTimer); startupTimer = null }
    if (periodicTimer) { clearInterval(periodicTimer); periodicTimer = null }
  }

  return {
    getState: () => state,
    check,
    apply,
    savePrefs,
    start,
    stop,
  }
}
