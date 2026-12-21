export const UPDATE_REPO = 'Daijunfan/Polaris'
export const DEFAULT_UPDATE_FEED_URL = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`
export const UPDATE_RELEASES_PAGE = `https://github.com/${UPDATE_REPO}/releases`
export const DEFAULT_CHECK_INTERVAL_HOURS = 4
export const CHECK_INTERVAL_OPTIONS = [1, 4, 12, 24]

export function normalizeVersion(raw) {
  return String(raw || '').trim().replace(/^v/i, '')
}

export function parseSemver(raw) {
  const clean = normalizeVersion(raw)
  const match = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/)
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || '',
  }
}

export function compareSemver(a, b) {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return 0
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1
  if (!pa.prerelease && pb.prerelease) return 1
  if (pa.prerelease && !pb.prerelease) return -1
  if (pa.prerelease === pb.prerelease) return 0
  return pa.prerelease > pb.prerelease ? 1 : -1
}

export function normalizeUpdatePrefs(raw = {}) {
  const autoCheck = raw?.autoCheck !== false
  const hoursNum = Number(raw?.intervalHours)
  const intervalHours = CHECK_INTERVAL_OPTIONS.includes(hoursNum) ? hoursNum : DEFAULT_CHECK_INTERVAL_HOURS
  return { autoCheck, intervalHours }
}

export function selectReleaseAsset(assets = [], { platform = process.platform, arch = process.arch } = {}) {
  const list = Array.isArray(assets)
    ? assets
        .filter(item => item && typeof item.name === 'string' && typeof (item.browser_download_url || item.url) === 'string')
        .map(item => ({
          name: item.name,
          url: item.browser_download_url || item.url,
          size: Number.isFinite(Number(item.size)) ? Number(item.size) : 0,
        }))
    : []
  if (!list.length) return null

  const lower = list.map(a => ({ ...a, low: a.name.toLowerCase() }))
  if (platform === 'darwin') {
    const isArm = arch === 'arm64'
    const archToken = isArm ? 'arm64' : 'x64'
    return (
      lower.find(a => a.low.endsWith('.dmg') && a.low.includes(archToken)) ||
      lower.find(a => a.low.endsWith('.dmg') && !a.low.includes(isArm ? 'x64' : 'arm64')) ||
      lower.find(a => a.low.endsWith('.dmg')) ||
      null
    )
  }
  if (platform === 'win32') {
    return (
      lower.find(a => a.low.endsWith('.exe') && a.low.includes('setup') && a.low.includes('x64')) ||
      lower.find(a => a.low.endsWith('.exe') && a.low.includes('setup')) ||
      lower.find(a => a.low.endsWith('.exe') && !a.low.includes('portable')) ||
      lower.find(a => a.low.endsWith('.exe')) ||
      null
    )
  }
  return null
}

export function isTrustedUpdateUrl(rawUrl, { allowLocalhost = false } = {}) {
  try {
    const u = new URL(String(rawUrl || '').trim())
    if (allowLocalhost && (u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
      return true
    }
    if (u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase()
    return (
      host === 'github.com' ||
      host === 'api.github.com' ||
      host.endsWith('.githubusercontent.com')
    )
  } catch {
    return false
  }
}

export function summarizeReleaseNotes(body, maxLines = 10) {
  const lines = String(body || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .filter(l => !/^full changelog/i.test(l) && !/^\*\*full changelog/i.test(l))
  return lines.slice(0, maxLines).join('\n')
}

async function checkLatestReleaseViaHtmlFallback({
  current,
  platform,
  arch,
  fetchImpl,
  timeoutMs,
  checkedAt,
}) {
  const latestPage = `${UPDATE_RELEASES_PAGE}/latest`
  const pageRes = await fetchImpl(latestPage, {
    headers: { 'User-Agent': `Polaris-Desktop/${current}`, Accept: 'text/html' },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!pageRes.ok) {
    throw new Error(`检查更新失败（HTTP ${pageRes.status}）`)
  }
  const finalUrl = String(pageRes.url || latestPage)
  const tagMatch = finalUrl.match(/\/releases\/tag\/([^/?#]+)/i)
  if (!tagMatch) {
    throw new Error('未能解析最新版本号，请稍后重试')
  }
  const rawTag = decodeURIComponent(tagMatch[1])
  const latest = normalizeVersion(rawTag)
  const available = compareSemver(latest, current) > 0
  let assets = []
  try {
    const assetsRes = await fetchImpl(`${UPDATE_RELEASES_PAGE}/expanded_assets/${encodeURIComponent(rawTag)}`, {
      headers: { 'User-Agent': `Polaris-Desktop/${current}`, Accept: 'text/html' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (assetsRes.ok) {
      const html = await assetsRes.text()
      const hrefRe = /href="(\/Daijunfan\/Polaris\/releases\/download\/[^"]+)"/gi
      const seen = new Set()
      let m
      while ((m = hrefRe.exec(html)) !== null) {
        const rel = m[1]
        if (seen.has(rel)) continue
        seen.add(rel)
        const name = decodeURIComponent(rel.split('/').pop() || '')
        if (!name) continue
        assets.push({ name, browser_download_url: `https://github.com${rel}`, size: 0 })
      }
    }
  } catch {}
  if (!assets.length && latest) {
    const base = `${UPDATE_RELEASES_PAGE}/download/${encodeURIComponent(rawTag)}`
    assets = [
      { name: `Polaris-${latest}-mac-arm64.dmg`, browser_download_url: `${base}/Polaris-${latest}-mac-arm64.dmg`, size: 0 },
      { name: `Polaris-${latest}-mac-x64.dmg`, browser_download_url: `${base}/Polaris-${latest}-mac-x64.dmg`, size: 0 },
      { name: `Polaris-${latest}-win-x64-setup.exe`, browser_download_url: `${base}/Polaris-${latest}-win-x64-setup.exe`, size: 0 },
    ]
  }
  const asset = selectReleaseAsset(assets, { platform, arch })
  return {
    status: available ? 'available' : 'up-to-date',
    available,
    currentVersion: current,
    latestVersion: latest,
    releaseName: latest ? `北极星 Polaris v${latest}` : rawTag,
    releaseUrl: isTrustedUpdateUrl(finalUrl) ? finalUrl : UPDATE_RELEASES_PAGE,
    publishedAt: null,
    notes: '',
    asset: asset ? { name: asset.name, url: asset.url, size: asset.size } : null,
    checkedAt,
    error: '',
  }
}

export async function checkLatestRelease({
  currentVersion,
  platform = process.platform,
  arch = process.arch,
  feedUrl = process.env.POLARIS_UPDATE_FEED_URL || DEFAULT_UPDATE_FEED_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
} = {}) {
  const current = normalizeVersion(currentVersion || '0.0.0')
  const checkedAt = new Date().toISOString()
  const allowLocalhost = Boolean(process.env.POLARIS_UPDATE_FEED_URL)
  if (!isTrustedUpdateUrl(feedUrl, { allowLocalhost })) {
    throw new Error('更新源地址不受信任')
  }
  const response = await fetchImpl(feedUrl, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': `Polaris-Desktop/${current}`,
    },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) {
    if (response.status === 404) {
      return {
        status: 'up-to-date',
        available: false,
        currentVersion: current,
        latestVersion: current,
        releaseName: '',
        releaseUrl: UPDATE_RELEASES_PAGE,
        publishedAt: null,
        notes: '',
        asset: null,
        checkedAt,
        error: '',
      }
    }
    if ((response.status === 403 || response.status === 429) && feedUrl === DEFAULT_UPDATE_FEED_URL) {
      return checkLatestReleaseViaHtmlFallback({ current, platform, arch, fetchImpl, timeoutMs, checkedAt })
    }
    throw new Error(`检查更新失败（HTTP ${response.status}）`)
  }
  const release = await response.json()
  const latest = normalizeVersion(release?.tag_name || release?.name || current)
  const available = compareSemver(latest, current) > 0
  const asset = selectReleaseAsset(release?.assets, { platform, arch })
  return {
    status: available ? 'available' : 'up-to-date',
    available,
    currentVersion: current,
    latestVersion: latest,
    releaseName: String(release?.name || (latest ? `v${latest}` : '')).trim(),
    releaseUrl: isTrustedUpdateUrl(release?.html_url, { allowLocalhost }) ? release.html_url : UPDATE_RELEASES_PAGE,
    publishedAt: release?.published_at || null,
    notes: summarizeReleaseNotes(release?.body || ''),
    asset: asset ? { name: asset.name, url: asset.url, size: asset.size } : null,
    checkedAt,
    error: '',
  }
}
