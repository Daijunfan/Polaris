import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkLatestRelease,
  compareSemver,
  isTrustedUpdateUrl,
  normalizeUpdatePrefs,
  selectReleaseAsset,
} from '../lib/updater.js'

test('compareSemver 正确比较主次修订与预发布版本', () => {
  assert.equal(compareSemver('v5.1.0', '5.0.0'), 1)
  assert.equal(compareSemver('5.0.0', 'v5.1.0'), -1)
  assert.equal(compareSemver('5.1.0', 'v5.1.0'), 0)
  assert.equal(compareSemver('5.1.0', '5.1.0-beta.1'), 1)
  assert.equal(compareSemver('5.10.0', '5.2.9'), 1)
})

test('selectReleaseAsset 准确匹配 macOS arm64/x64 DMG 与 Windows x64 Setup EXE', () => {
  const assets = [
    { name: 'Polaris-5.1.0-mac-x64.dmg', browser_download_url: 'https://github.com/Daijunfan/Polaris/releases/download/v5.1.0/Polaris-5.1.0-mac-x64.dmg', size: 95000000 },
    { name: 'Polaris-5.1.0-mac-arm64.dmg', browser_download_url: 'https://github.com/Daijunfan/Polaris/releases/download/v5.1.0/Polaris-5.1.0-mac-arm64.dmg', size: 91000000 },
    { name: 'Polaris-5.1.0-win-x64-portable.exe', browser_download_url: 'https://github.com/Daijunfan/Polaris/releases/download/v5.1.0/Polaris-5.1.0-win-x64-portable.exe', size: 88000000 },
    { name: 'Polaris-5.1.0-win-x64-setup.exe', browser_download_url: 'https://github.com/Daijunfan/Polaris/releases/download/v5.1.0/Polaris-5.1.0-win-x64-setup.exe', size: 89000000 },
  ]
  assert.equal(selectReleaseAsset(assets, { platform: 'darwin', arch: 'arm64' })?.name, 'Polaris-5.1.0-mac-arm64.dmg')
  assert.equal(selectReleaseAsset(assets, { platform: 'darwin', arch: 'x64' })?.name, 'Polaris-5.1.0-mac-x64.dmg')
  assert.equal(selectReleaseAsset(assets, { platform: 'win32', arch: 'x64' })?.name, 'Polaris-5.1.0-win-x64-setup.exe')
})

test('isTrustedUpdateUrl 仅放行官方 GitHub 域名并拒绝任意域', () => {
  assert.equal(isTrustedUpdateUrl('https://api.github.com/repos/Daijunfan/Polaris/releases/latest'), true)
  assert.equal(isTrustedUpdateUrl('https://github.com/Daijunfan/Polaris/releases/download/v5.1.0/Polaris-5.1.0-mac-arm64.dmg'), true)
  assert.equal(isTrustedUpdateUrl('https://objects.githubusercontent.com/github-production-release-asset/foo.dmg'), true)
  assert.equal(isTrustedUpdateUrl('http://github.com/Daijunfan/Polaris/releases'), false)
  assert.equal(isTrustedUpdateUrl('https://evil.example.com/Polaris.dmg'), false)
})

test('normalizeUpdatePrefs 规范自动检查开关与周期选项', () => {
  assert.deepEqual(normalizeUpdatePrefs({}), { autoCheck: true, intervalHours: 4 })
  assert.deepEqual(normalizeUpdatePrefs({ autoCheck: false, intervalHours: 12 }), { autoCheck: false, intervalHours: 12 })
  assert.deepEqual(normalizeUpdatePrefs({ autoCheck: true, intervalHours: 999 }), { autoCheck: true, intervalHours: 4 })
})

test('checkLatestRelease 识别新版本并提取对应安装包与更新说明', async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      tag_name: 'v5.1.0',
      name: '北极星 Polaris v5.1.0',
      html_url: 'https://github.com/Daijunfan/Polaris/releases/tag/v5.1.0',
      published_at: '2026-12-17T03:00:00Z',
      body: '- 全新极光玻璃设计\n- 支持一键更新与定时检查',
      assets: [
        { name: 'Polaris-5.1.0-mac-arm64.dmg', browser_download_url: 'https://github.com/Daijunfan/Polaris/releases/download/v5.1.0/Polaris-5.1.0-mac-arm64.dmg', size: 92000000 },
      ],
    }),
  })
  const newer = await checkLatestRelease({
    currentVersion: '5.0.0',
    platform: 'darwin',
    arch: 'arm64',
    fetchImpl: mockFetch,
  })
  assert.equal(newer.available, true)
  assert.equal(newer.status, 'available')
  assert.equal(newer.latestVersion, '5.1.0')
  assert.equal(newer.asset?.name, 'Polaris-5.1.0-mac-arm64.dmg')
  assert.match(newer.notes, /一键更新/)

  const same = await checkLatestRelease({
    currentVersion: '5.1.0',
    platform: 'darwin',
    arch: 'arm64',
    fetchImpl: mockFetch,
  })
  assert.equal(same.available, false)
  assert.equal(same.status, 'up-to-date')
})

test('checkLatestRelease 在 GitHub API 403 限流时自动回退网页直查且无速率限制', async () => {
  const mockFetch = async url => {
    if (String(url).includes('api.github.com')) {
      return { ok: false, status: 403 }
    }
    if (String(url).endsWith('/releases/latest')) {
      return { ok: true, status: 200, url: 'https://github.com/Daijunfan/Polaris/releases/tag/v5.1.5' }
    }
    if (String(url).includes('/expanded_assets/v5.1.5')) {
      return {
        ok: true,
        status: 200,
        text: async () => '<a href="/Daijunfan/Polaris/releases/download/v5.1.5/Polaris-5.1.5-win-x64-setup.exe">win</a><a href="/Daijunfan/Polaris/releases/download/v5.1.5/Polaris-5.1.5-mac-arm64.dmg">mac</a>',
      }
    }
    return { ok: false, status: 404 }
  }
  const win = await checkLatestRelease({ currentVersion: '5.1.4', platform: 'win32', arch: 'x64', fetchImpl: mockFetch })
  assert.equal(win.status, 'available')
  assert.equal(win.latestVersion, '5.1.5')
  assert.equal(win.asset?.name, 'Polaris-5.1.5-win-x64-setup.exe')

  const mac = await checkLatestRelease({ currentVersion: '5.1.4', platform: 'darwin', arch: 'arm64', fetchImpl: mockFetch })
  assert.equal(mac.status, 'available')
  assert.equal(mac.asset?.name, 'Polaris-5.1.5-mac-arm64.dmg')
})
