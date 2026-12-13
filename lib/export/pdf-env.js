import fs from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"

let cachedBrowserExe
let cachedCjkFont
const cachedFontFaces = new Map()

function safeExists(target) {
  try {
    return Boolean(target && fs.existsSync(target) && fs.statSync(target).isFile())
  } catch {
    return false
  }
}

function findPlaywrightBrowser(platform = process.platform) {
  const roots = []
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
    roots.push(process.env.PLAYWRIGHT_BROWSERS_PATH)
  }
  if (platform === 'win32') {
    if (process.env.LOCALAPPDATA) roots.push(path.join(process.env.LOCALAPPDATA, 'ms-playwright'))
  } else if (platform === 'darwin') {
    roots.push(path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'))
  } else {
    roots.push(path.join(os.homedir(), '.cache', 'ms-playwright'))
  }

  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue
    let entries = []
    try {
      entries = fs.readdirSync(root, { withFileTypes: true })
        .filter(d => d.isDirectory() && /^(?:chromium|chromium_headless_shell)-/.test(d.name))
        .map(d => d.name)
        .sort()
        .reverse()
    } catch {
      continue
    }

    for (const dir of entries) {
      const base = path.join(root, dir)
      const candidates = platform === 'win32'
        ? [
            path.join(base, 'chrome-win64', 'chrome.exe'),
            path.join(base, 'chrome-win', 'chrome.exe'),
            path.join(base, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
            path.join(base, 'chrome-headless-shell-win32', 'chrome-headless-shell.exe'),
          ]
        : platform === 'darwin'
          ? [
              path.join(base, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
              path.join(base, 'chrome-mac', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
              path.join(base, 'chrome-mac-arm64', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
              path.join(base, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
              path.join(base, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
              path.join(base, 'chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
            ]
          : [
              path.join(base, 'chrome-linux', 'chrome'),
              path.join(base, 'chrome-linux64', 'chrome'),
              path.join(base, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
            ]

      for (const exe of candidates) {
        if (safeExists(exe)) return exe
      }
    }
  }
  return null
}

export function findBrowserExecutable() {
  if (process.env.POLARIS_PDF_BROWSER && safeExists(process.env.POLARIS_PDF_BROWSER)) {
    return process.env.POLARIS_PDF_BROWSER
  }
  if (cachedBrowserExe !== undefined) {
    if (!cachedBrowserExe || safeExists(cachedBrowserExe)) return cachedBrowserExe
  }

  const platform = process.platform
  const candidates = []

  if (platform === 'win32') {
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const pf = process.env.ProgramFiles || 'C:\\Program Files'
    const local = process.env.LOCALAPPDATA || ''
    candidates.push(
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      local && path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      local && path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    )
  } else if (platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      path.join(os.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
    )
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
      '/snap/bin/chromium',
    )
  }

  for (const exe of candidates) {
    if (safeExists(exe)) {
      cachedBrowserExe = exe
      return exe
    }
  }
  cachedBrowserExe = findPlaywrightBrowser(platform)
  return cachedBrowserExe
}

function findFileRecursive(dir, matcher, maxDepth = 4) {
  if (!dir || maxDepth < 0 || !fs.existsSync(dir)) return null
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isFile() && matcher(entry.name)) return full
  }
  if (maxDepth > 0) {
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const found = findFileRecursive(path.join(dir, entry.name), matcher, maxDepth - 1)
      if (found) return found
    }
  }
  return null
}

export function findSystemCjkFont() {
  if (cachedCjkFont !== undefined) {
    if (!cachedCjkFont || safeExists(cachedCjkFont)) return cachedCjkFont
  }
  const platform = process.platform
  const direct = []

  if (platform === 'darwin') {
    direct.push(
      '/System/Library/Fonts/STHeiti Medium.ttc',
      '/System/Library/Fonts/STHeiti Light.ttc',
      '/System/Library/Fonts/Hiragino Sans GB.ttc',
      '/System/Library/Fonts/Supplemental/Songti.ttc',
      '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
      '/Library/Fonts/Arial Unicode.ttf',
    )
    for (const f of direct) {
      if (safeExists(f)) {
        cachedCjkFont = f
        return f
      }
    }
    const pingfang = findFileRecursive('/System/Library/AssetsV2', name => name === 'PingFang.ttc', 4)
    if (pingfang && safeExists(pingfang)) {
      cachedCjkFont = pingfang
      return pingfang
    }
  } else if (platform === 'win32') {
    const winDir = process.env.WINDIR || 'C:\\Windows'
    const fontsDir = path.join(winDir, 'Fonts')
    direct.push(
      path.join(fontsDir, 'msyh.ttc'),
      path.join(fontsDir, 'msyh.ttf'),
      path.join(fontsDir, 'simhei.ttf'),
      path.join(fontsDir, 'simsun.ttc'),
      path.join(fontsDir, 'Deng.ttf'),
      path.join(fontsDir, 'NotoSansSC-Regular.ttf'),
    )
    for (const f of direct) {
      if (safeExists(f)) {
        cachedCjkFont = f
        return f
      }
    }
  } else {
    direct.push(
      '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
      '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
      '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
      '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
      '/usr/share/fonts/wqy-zenhei/wqy-zenhei.ttc',
      '/usr/share/fonts/opentype/noto/NotoSansSC-Regular.otf',
    )
    for (const f of direct) {
      if (safeExists(f)) {
        cachedCjkFont = f
        return f
      }
    }
    const linuxFont = findFileRecursive(
      '/usr/share/fonts',
      name => /(?:NotoSansCJK|SourceHanSans|wqy-zenhei|PingFang|msyh).*\.(?:ttc|ttf|otf)$/i.test(name),
      4,
    )
    if (linuxFont && safeExists(linuxFont)) {
      cachedCjkFont = linuxFont
      return linuxFont
    }
  }
  cachedCjkFont = null
  return null
}

export function resolveFontFace(fontPath) {
  if (!fontPath || !/\.ttc$/i.test(fontPath)) return undefined
  if (cachedFontFaces.has(fontPath)) return cachedFontFaces.get(fontPath)
  try {
    const fontkit = createRequire(import.meta.resolve('pdfkit'))('fontkit')
    const collection = fontkit.openSync(fontPath)
    const faces = (collection?.fonts || [])
      .map(f => f?.postscriptName)
      .filter(name => typeof name === 'string' && name.length > 0 && !name.startsWith('.'))

    if (!faces.length) {
      cachedFontFaces.set(fontPath, undefined)
      return undefined
    }

    const picked =
      faces.find(name => /SC[-_]?(?:Regular|Medium|W3)$/i.test(name)) ||
      faces.find(name => /SC/i.test(name) && /(?:Regular|Medium|W3)/i.test(name)) ||
      faces.find(name => /SC/i.test(name)) ||
      faces.find(name => !/(?:TC|HK|MO)/i.test(name) && /(?:Regular|Medium|W3)/i.test(name)) ||
      faces.find(name => !/(?:TC|HK|MO)/i.test(name)) ||
      faces[0]
    cachedFontFaces.set(fontPath, picked)
    return picked
  } catch {
    cachedFontFaces.set(fontPath, undefined)
    return undefined
  }
}

