import { describe, it, expect } from 'vitest'
import { selectUpdate, checkForUpdate } from './update.js'

const installed = { id: 'ch.duartesantos.opengym', version: '1.4.5', code: 30 }
function release(code) {
  const tag_name = 'android-v1.4.5-' + code
  const asset = (name, size) => ({
    name, state: 'uploaded', size, digest: 'sha256:' + 'a'.repeat(64),
    browser_download_url: `https://github.com/bitA23187/opengym-agent/releases/download/${tag_name}/${name}`,
  })
  return { tag_name, body: ' Home changes ', assets: [
    asset(`openGym-v29-to-v${code}.patch`, 12),
    asset(`openGym-v30-to-v${code}.patch`, 22),
    asset(`openGym-v${code}.apk`, 224000000),
  ] }
}

describe('Android releases', () => {
  it('orders by native code and only selects the exact direct upgrade', () => {
    const info = selectUpdate([release(31), release(34), release(32)], installed)
    expect(info).toMatchObject({ code: 34, latestVersion: '1.4.5', notes: 'Home changes',
      patch: { size: 22, hash: 'a'.repeat(64) }, apk: { size: 224000000 } })
    expect(info.patch.url).toMatch(/openGym-v30-to-v34.patch$/)
    expect(selectUpdate([release(31)], { ...installed, code: 27 }).patch).toBeNull()
  })

  it('ignores source tags, old date tags, drafts, prereleases and downgrades', () => {
    expect(selectUpdate([release(30), release(29), { ...release(33), draft: true },
      { ...release(32), prerelease: true }, { tag_name: 'agent-v5.0.0' },
      { tag_name: 'android-1.4.4-20261105' }], installed)).toBeNull()
  })

  it('rejects the test application ID before making a request', async () => {
    await expect(checkForUpdate({ ...installed, id: installed.id + '.test' })).rejects.toThrow('Unsupported')
  })

  it.each([{ digest: null }, { state: 'new' }, { size: -1 }, { size: 2 ** 31 },
    { browser_download_url: 'https://example.org/x' }])('refuses invalid assets %j', invalid => {
    const next = release(31)
    Object.assign(next.assets[1], invalid)
    expect(selectUpdate([next], installed).patch).toBeNull()
    Object.assign(next.assets[2], invalid)
    expect(() => selectUpdate([next], installed)).toThrow('verified APK')
  })
  it('prefers full downloads to larger patches', () => {
    const next = release(31)
    next.assets[1].size = next.assets[2].size
    expect(selectUpdate([next], installed).patch).toBeNull()
  })
})
