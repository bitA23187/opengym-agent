// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Settings from './Settings.jsx'
import { useUI } from '../store/useUI.js'
import { AutoUpdate } from '../components/AndroidUpdate.jsx'
import { bindUI } from '../components/ui.jsx'
import { autoDue, autoEnabled, markChecked, skipped } from '../lib/update-preferences.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const native = vi.hoisted(() => ({
  mobile: true, android: true, downloadFile: vi.fn(), requestInstall: vi.fn(), installApk: vi.fn(),
}))
vi.mock('@capacitor/core', async original => {
  const core = await original()
  return { ...core, registerPlugin: (name, ...args) => name === 'Install' ? native : core.registerPlugin(name, ...args) }
})
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Filesystem: { downloadFile: native.downloadFile, addListener: async () => ({ remove: async () => {} }) },
}))
vi.mock('../lib/mobile.js', async original => ({
  ...await original(), get MOBILE() { return native.mobile }, isAndroid: async () => native.android,
}))
vi.mock('@capacitor/app', () => ({
  App: { getInfo: async () => ({ id: 'ch.duartesantos.opengym', build: '30', version: '1.4.5' }) },
}))

function release(code) {
  const tag_name = 'android-v1.4.5-' + code
  const assets = [`openGym-v${code}.apk`, `openGym-v30-to-v${code}.patch`].map((name, i) => ({
    name, size: (i ? 2 : 214) * 1048576, digest: 'sha256:' + 'b'.repeat(64), state: 'uploaded',
    browser_download_url: `https://github.com/bitA23187/opengym-agent/releases/download/${tag_name}/${name}`,
  }))
  return { tag_name, assets, body: 'Release notes <b>here</b>' }
}

let host, root, releases, request
function Sheets() {
  const sheets = useUI(s => s.sheets)
  return sheets.map(s => <div key={s.id}>{s.render(() => useUI.getState().closeSheet(s.id))}</div>)
}
beforeEach(() => {
  vi.clearAllMocks()
  native.mobile = true
  native.android = true
  localStorage.clear()
  bindUI(useUI)
  releases = [release(31)]
  request = vi.fn(async url => url.includes('pages.dev')
    ? Response.json({ schema: 1, release: releases[0] })
    : Response.json(releases))
  vi.stubGlobal('fetch', request)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  useUI.setState({ sheets: [], timer: null })
  host.remove()
  vi.unstubAllGlobals()
})

const mount = async element => {
  await act(async () => { root.render(<MemoryRouter>{element}<Sheets /></MemoryRouter>) })
}
const click = async label => {
  const el = [...host.querySelectorAll('.lrow, button')].find(r => r.textContent.includes(label))
  await act(async () => { el.click() })
}
const resume = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')) })

describe('Android updater', () => {
  it.each([false, true])('hides updates outside Android (mobile %s)', async mobile => {
    native.mobile = mobile
    native.android = false
    await mount(<Settings page="about" />)
    expect(host.textContent).not.toContain('Check for updates')
    expect(host.textContent.includes('Get the Android app')).toBe(!mobile)
    expect(request).not.toHaveBeenCalled()
  })

  it('manual checks bypass the device preference and always refresh the release list', async () => {
    await mount(<Settings page="about" />)
    expect(host.textContent).toContain('1.4.5 (30)')
    await act(async () => { host.querySelector('[role=switch]').click() })
    expect(autoEnabled()).toBe(false)
    expect(autoDue(Date.now())).toBe(false)
    releases = [release(30)]
    await click('Check for updates')
    expect(useUI.getState().toastMsg).toContain('latest version')
    releases = [release(31)]
    await click('Check for updates')
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls[0][0]).toBe('https://opengym-agent-updates.pages.dev/update.json')
    expect(host.textContent).toContain('Update to 1.4.5 (31)?')
    expect(host.textContent).toContain('Release notes <b>here</b>')
    expect(host.textContent).toContain('2.00 MB')
    expect(host.textContent).toContain('214.00 MB')
  })

  it('waits for rest to finish, throttles checks and respects only the skipped build', async () => {
    useUI.setState({ timer: { left: 10 } })
    await mount(<AutoUpdate />)
    expect(request).not.toHaveBeenCalled()
    await act(async () => { useUI.setState({ timer: null }) })
    await click('Skip this version')
    expect(skipped(31)).toBe(true)
    await resume()
    expect(request).toHaveBeenCalledTimes(1)
    markChecked(Date.now() - 86400000)
    await resume()
    expect(request).toHaveBeenCalledTimes(2)
    expect(host.textContent).toBe('')
    releases = [release(32)]
    markChecked(Date.now() - 86400000)
    await resume()
    expect(host.textContent).toContain('(32)')
    await click('Later')
    expect(skipped(32)).toBe(false)
  })

  it('only downloads a full package after explicit confirmation of the fallback', async () => {
    native.installApk.mockRejectedValueOnce(new Error('Different base APK'))
    await mount(<Settings page="about" />)
    await click('Check for updates')
    expect(native.downloadFile).not.toHaveBeenCalled()
    await click('Download & Install')
    expect(native.downloadFile).toHaveBeenCalledTimes(1)
    expect(native.downloadFile.mock.calls[0][0].url).toMatch(/openGym-v30-to-v31.patch$/)
    expect(native.installApk.mock.calls[0][0]).toMatchObject({ delta: true, patchHash: 'b'.repeat(64) })
    expect(host.textContent).toContain('Full APK')
    await click('Download & Install')
    expect(native.downloadFile.mock.calls[1][0].url).toMatch(/openGym-v31.apk$/)
    expect(native.installApk.mock.calls[1][0]).toMatchObject({ delta: false, code: 31, sha256: 'b'.repeat(64) })
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('does not download when Android refuses permission', async () => {
    native.requestInstall.mockRejectedValueOnce({ code: 'permission' })
    await mount(<Settings page="about" />)
    await click('Check for updates')
    await click('Download & Install')
    expect(native.downloadFile).not.toHaveBeenCalled()
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(useUI.getState().toastMsg).toContain('Allow installs')
  })

  it('falls back to GitHub when static metadata is invalid', async () => {
    await mount(<Settings page="about" />)
    const bad = release(32)
    bad.assets[0].digest = null
    request.mockResolvedValueOnce(Response.json({ schema: 1, release: bad }))
    await click('Check for updates')
    expect(request.mock.calls[1][0]).toBe('https://api.github.com/repos/bitA23187/opengym-agent/releases?per_page=100')
    expect(host.textContent).toContain('Update to 1.4.5 (31)?')
  })

  it('distinguishes GitHub rate limiting from a timeout', async () => {
    await mount(<Settings page="about" />)
    request.mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response(null, { status: 403, headers: { 'X-RateLimit-Remaining': '0' } }))
    await click('Check for updates')
    expect(useUI.getState().toastMsg).toContain('GitHub rate limit')
    request.mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))
    await click('Check for updates')
    expect(useUI.getState().toastMsg).toContain('timed out')
  })

  it('allows a manual retry after a failed network request', async () => {
    await mount(<Settings page="about" />)
    request.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
    await click('Check for updates')
    expect(useUI.getState().toastMsg).toContain('Couldn’t reach the update service')
    await click('Check for updates')
    expect(host.textContent).toContain('Download & Install')
  })
})
