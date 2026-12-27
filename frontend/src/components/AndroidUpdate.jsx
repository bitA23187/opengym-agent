import { createRef, useEffect, useImperativeHandle, useState } from 'react'
import { useUI } from '../store/useUI.js'
import { confirmSheet } from '../sheets.jsx'
import { t } from '../lib/i18n.js'
import { isAndroid } from '../lib/mobile.js'
import { installedAndroid, checkForUpdate, downloadAndInstall } from '../lib/update.js'
import { autoDue, markChecked, skipped, skipVersion } from '../lib/update-preferences.js'

const size = file => t('{0} MB', (file.size / 1048576).toFixed(2))

export function offerUpdate(info) {
  const version = `${info.latestVersion} (${info.code})`
  useUI.getState().openSheet(close => (
    <div style={{ textAlign: 'center' }}>
      <h3>{t('Update to {0}?', version)}</h3>
      <div className="muted small">{t('You have v{0}', `${info.installed.version} (${info.installed.code})`)}</div>
      {info.notes && <div dir="auto" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '27vh', overflowY: 'auto', textAlign: 'start', margin: '12px 0' }}>{info.notes}</div>}
      {info.patch && <strong style={{ color: 'var(--acc)' }}>{t('Incremental update')} · {size(info.patch)}</strong>}
      <div className="muted small" style={{ marginBottom: 16 }}>{t('Full APK')} · {size(info.apk)}</div>
      <button className="btn primary" onClick={() => { close(); runUpdate(info) }}>{t('Download & Install')}</button>
      <button className="btn ghost" onClick={close}>{t('Later')}</button>
      <button className="btn ghost dim" onClick={() => { skipVersion(info.code); close() }}>{t('Skip this version')}</button>
    </div>
  ), { kind: 'center' })
}

async function runUpdate(info) {
  const report = createRef()
  const ui = useUI.getState()
  const progress = ui.openSheet(() => <Progress ref={report} />, { locked: true })
  try {
    await downloadAndInstall(info, fraction => report.current?.(fraction))
    progress.close()
  } catch (error) {
    progress.close()
    if (error.code === 'permission') {
      ui.toast(t('Allow installs from openGym to update.'))
    } else if (info.patch) {
      confirmSheet({
        title: t('Update failed: {0}', t('Incremental update')),
        message: t('Full APK') + ' · ' + size(info.apk),
        confirmText: t('Download & Install'),
        onConfirm: () => runUpdate({ ...info, patch: null }),
      })
    } else {
      ui.toast(t('Update failed: {0}', error.message))
    }
  }
}

function Progress({ ref }) {
  const [fraction, setFraction] = useState(0)
  useImperativeHandle(ref, () => setFraction, [])
  return <div style={{ textAlign: 'center', padding: '8px 0' }}>
    <h3>{fraction >= 1 ? t('Preparing and verifying APK…') : t('Downloading update…')}</h3>
    <progress style={{ width: '100%', accentColor: 'var(--acc)', margin: '16px 0' }} value={fraction} max={1} />
    <div className="muted small">{t('{0} %', Math.min(100, Math.floor(fraction * 100)))}</div>
  </div>
}

let retryAfter = 0

export function AutoUpdate() {
  const busy = useUI(s => !!(s.timer || s.work || s.sheets.length))
  useEffect(() => {
    if (busy) return
    let stopped = false
    const check = async () => {
      const now = Date.now()
      if (document.hidden || now < retryAfter || !autoDue(now)) return
      if (!await isAndroid() || stopped) return
      const info = await checkForUpdate(await installedAndroid())
      if (stopped || document.hidden || !autoDue(Date.now())) return
      markChecked(Date.now())
      if (info && !skipped(info.code)) offerUpdate(info)
    }
    const resume = () => {
      check().catch(() => { retryAfter = Date.now() + 15 * 60 * 1000 })
    }
    resume()
    document.addEventListener('visibilitychange', resume)
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', resume)
    }
  }, [busy])
  return null
}
