import { MOBILE } from './mobile.js'

const REPO = 'bitA23187/opengym-agent'
const FEED = 'https://opengym-agent-updates.pages.dev/update.json'
const LIST = `https://api.github.com/repos/${REPO}/releases?per_page=100`
const PACKAGE = 'ch.duartesantos.opengym'

export async function installedAndroid() {
  const { App } = await import('@capacitor/app')
  const { id, build, version } = await App.getInfo()
  return { id, code: Number(build), version }
}

function asset(release, name) {
  const item = release.assets?.find(a => a.name === name)
  if (!item || item.state !== 'uploaded' || !Number.isInteger(item.size) ||
      item.size <= 0 || item.size > 2 ** 30 || !/^sha256:[0-9a-f]{64}$/.test(item.digest)) return null
  const url = `https://github.com/${REPO}/releases/download/${release.tag_name}/${name}`
  if (item.browser_download_url !== url) return null
  return { size: item.size, hash: item.digest.slice(7), url }
}

// The repository also ships source releases. Only Android tags carrying a native build
// number participate, even when GitHub marks a different release as "latest".
export function selectUpdate(releases, installed) {
  let latest = null
  for (const release of releases) {
    if (release.draft || release.prerelease) continue
    const match = /^android-v(\d+\.\d+\.\d+)-([1-9]\d{0,9})$/.exec(release.tag_name)
    if (!match) continue
    const code = Number(match[2])
    if (code > 2100000000 || code <= installed.code || code <= (latest?.code || 0)) continue
    const apk = asset(release, `openGym-v${code}.apk`)
    const patch = asset(release, `openGym-v${installed.code}-to-v${code}.patch`)
    latest = {
      code, installed, latestVersion: match[1], notes: String(release.body || '').trim(),
      apk, patch: patch && patch.size < apk?.size ? patch : null,
    }
  }
  if (latest && !latest.apk) throw new Error('Missing verified APK')
  return latest
}

async function readJSON(url, timeout) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: controller.signal })
    if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
      throw new Error('rate-limit')
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

async function loadReleases() {
  try {
    const feed = await readJSON(FEED, 6000)
    // Even an up-to-date phone must reject a malformed feed and try the origin.
    if (feed?.schema === 1 && selectUpdate([feed.release], { code: 0 })) return [feed.release]
  } catch {
    // Some networks cannot reach pages.dev. The GitHub API is independent.
  }
  return readJSON(LIST, 10000)
}

let pending
export async function checkForUpdate(installed) {
  if (installed.id !== PACKAGE || !Number.isInteger(installed.code) || installed.code <= 0) {
    throw new Error('Unsupported Android package')
  }
  pending ??= loadReleases().finally(() => { pending = null })
  return selectUpdate(await pending, installed)
}

let install
let updating = false
export async function downloadAndInstall(info, onProgress) {
  if (!MOBILE || updating) throw new Error('Update unavailable')
  updating = true
  try {
    const { registerPlugin } = await import('@capacitor/core')
    const { Filesystem, Directory } = await import('@capacitor/filesystem')
    install ??= registerPlugin('Install')
    await install.requestInstall()
    const file = info.patch || info.apk
    const path = info.patch ? 'opengym-update.patch' : 'opengym-update.apk'
    const directory = Directory.Cache
    const listener = await Filesystem.addListener('progress', p => {
      if (p.url === file.url) onProgress(p.bytes / file.size)
    })
    try {
      await Filesystem.downloadFile({ url: file.url, path, directory, progress: true, connectTimeout: 15000, readTimeout: 60000 })
    } catch (error) {
      await Filesystem.deleteFile({ directory, path }).catch(() => {})
      throw error
    } finally {
      await listener.remove()
    }
    onProgress(1)
    await install.installApk({
      size: info.apk.size, code: info.code, sha256: info.apk.hash,
      delta: !!info.patch, patchHash: info.patch?.hash,
    })
  } finally {
    updating = false
  }
}
