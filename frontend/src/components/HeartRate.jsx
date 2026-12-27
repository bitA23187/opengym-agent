import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { api } from '../lib/api.js'
import { cachedRead, invalidateRead, refreshRead } from '../lib/read-cache.js'
import { t } from '../lib/i18n.js'
import { heartWorkoutKey, heartChartSegments } from '../lib/heart-rate.js'
import { menuSheet, confirmSheet } from '../sheets.jsx'
import Icon from './Icon.jsx'
import { Row, Section } from './ui.jsx'

const time = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const labelStyle = { fontSize: 11, fill: 'var(--label-2)' }
export function HeartRateChart({ samples, start, end, setEvents = [] }) {
  if (!samples.length) return null
  const min = Math.floor(Math.min(...samples.map(s => s.bpm)) / 10) * 10 - 5
  const max = Math.ceil(Math.max(...samples.map(s => s.bpm)) / 10) * 10 + 5
  const x = at => 36 + (at - start) / Math.max(1, end - start) * 310
  const y = bpm => 148 - (bpm - min) / (max - min) * 126
  const events = setEvents.map(event => ({ ...event, ms: Date.parse(event.at) })).filter(event => Number.isFinite(event.ms) && event.ms >= start && event.ms <= end)
  return <svg viewBox="0 0 360 182" style={{ width: '100%', display: 'block' }} role="img" aria-label={t('Workout heart rate chart')}>
    {[min, (min + max) / 2, max].map(v => <g key={v}><line x1="36" x2="346" y1={y(v)} y2={y(v)} stroke="var(--sep)" /><text x="30" y={y(v) + 4} textAnchor="end" style={labelStyle}>{Math.round(v)}</text></g>)}
    {heartChartSegments(samples).map((points, i) => points.length === 1
      ? <circle key={i} cx={x(points[0].at)} cy={y(points[0].bpm)} r="2" fill="var(--acc)" />
      : <polyline key={i} points={points.map(s => `${x(s.at)},${y(s.bpm)}`).join(' ')} fill="none" stroke="var(--acc)" strokeWidth="1.5" strokeLinejoin="round" />)}
    {events.map((event, i) => <line key={i} data-set-event="" x1={x(event.ms)} x2={x(event.ms)} y1="151" y2="158" stroke="var(--label-2)" strokeWidth="1.5"><title>{t('Set logged at {0}', time(event.ms))}</title></line>)}
    <text x="36" y="174" style={labelStyle}>{time(start)}</text><text x="346" y="174" textAnchor="end" style={labelStyle}>{time(end)}</text>
  </svg>
}

export default function HeartRateSection({ w }) {
  const user = useStore(s => s.user)
  return user ? <HeartRatePanel key={user.id + ':' + heartWorkoutKey(w)} w={w} user={user} /> : null
}
function HeartRatePanel({ w, user }) {
  const key = heartWorkoutKey(w)
  const path = '/api/heart-rate/workout?workout_id=' + encodeURIComponent(key)
  const [data, setData] = useState(() => cachedRead(user, path))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const refreshVersion = useRef(0)
  const refresh = useCallback(async () => {
    if (!user) return
    const version = ++refreshVersion.current
    try {
      const record = await refreshRead(user, path, () => api(path))
      if (version !== refreshVersion.current) return
      setData(record); setError('')
      if (record.workoutTimeSynced) {
        const local = useStore.getState().S.workouts.find(w => heartWorkoutKey(w) === key)
        if (local && (local.start !== record.window.start || local.end !== record.window.end)) await useStore.getState().pullState()
      }
    } catch (e) { if (version === refreshVersion.current) setError(e.status === 404 ? t('Sync this workout to the server before adding heart rate.') : e.message) }
  }, [user, path, key])
  useEffect(() => { refresh(); return () => { ++refreshVersion.current } }, [refresh, w.d])
  useEffect(() => {
    const resume = () => { if (document.visibilityState !== 'hidden') refresh() }
    window.addEventListener('focus', resume); document.addEventListener('visibilitychange', resume)
    return () => { window.removeEventListener('focus', resume); document.removeEventListener('visibilitychange', resume) }
  }, [refresh])
  const action = async fn => {
    setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const clear = () => action(async () => {
    await api(path, { method: 'DELETE' })
    invalidateRead(user, path)
    setData(null); await refresh()
  })
  const changeLink = payload => action(async () => {
    try {
      await api(path.replace('/workout?', '/link?'), { method: 'POST', body: JSON.stringify(payload) })
    } catch (e) {
      if (e.status === 409) {
        invalidateRead(user, path)
        await refresh()
      }
      throw e
    }
    invalidateRead(user, path)
    await refresh()
  })
  const exportData = () => action(async () => {
    const result = await api(path.replace('/workout?', '/export?'))
    const url = URL.createObjectURL(new Blob([JSON.stringify(result)], { type: 'application/json' }))
    const a = document.createElement('a'); a.href = url; a.download = `heart-rate-${w.d}.json`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  const confirmDelete = () => confirmSheet({
    title: t('Delete heart rate'),
    message: t('Delete this workout’s imported heart rate? Your workout stays saved.'),
    confirmText: t('Delete'), danger: true, onConfirm: clear,
  })
  const openMenu = () => menuSheet({
    title: t('Training heart rate'),
    sections: [{ items: [
      { icon: 'reset', label: t('Refresh heart rate'), disabled: busy, onClick: refresh },
      data?.hasStoredData && { icon: 'download', label: t('Export heart rate'), disabled: busy, onClick: exportData },
      data?.manualLinkId
        ? { icon: 'undo', label: t('Undo link'), disabled: busy, onClick: () => changeLink({ unlink_id: data.manualLinkId }) }
        : data?.hasStoredData && { icon: 'trash', label: t('Delete heart rate'), danger: true, disabled: busy, onClick: confirmDelete },
    ] }],
  })
  const hasSamples = data?.samples?.length > 0
  const metrics = data?.metrics
  const options = data?.options || []
  const setEvents = metrics?.logged_set_events ?? data?.logged_set_events ?? []
  const duration = seconds => Number.isFinite(seconds) ? t('{0} min', Math.round(seconds / 6) / 10) : '–'
  const windowTime = ({ start, end }) => time(start) + '–' + time(end)
  const number = value => Number.isFinite(value) ? Math.round(value * 10) / 10 : '–'
  return <section aria-label={t('Training heart rate')} style={{ margin: '16px 0', padding: '14px 0', borderTop: '1px solid var(--sep)', borderBottom: '1px solid var(--sep)' }}>
    <div className="heart-head">
      <strong>{t('Training heart rate')}</strong>
      <span className="small muted">Apple 健康</span>
      <button type="button" className="iconbtn" aria-label={t('More')} title={t('More')} onClick={openMenu}><Icon name="more" /></button>
    </div>
    {hasSamples ? <>
      {data.manualLinkId && <div className="heart-link-status" role="status">
        <span className="small">{t('Apple workout linked')}</span>
        <span className="small muted">{windowTime(data.window)} · {duration((data.window.end - data.window.start) / 1000)}</span>
      </div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, margin: '12px 0 4px' }}>
        <div><strong>{number(metrics ? metrics.observed_time_mean_bpm : data.summary?.sampleMean)}</strong><div className="small muted">{t('Average')} · bpm</div></div>
        <div><strong>{number(metrics?.min_bpm ?? data.summary?.min)}–{number(metrics?.max_bpm ?? data.summary?.max)}</strong><div className="small muted">{t('Heart rate range')} · bpm</div></div>
      </div>
      <HeartRateChart samples={data.samples} start={data.window?.start ?? w.start} end={data.window?.end ?? w.end} setEvents={setEvents} />
    </> : options.length > 0 ? <Section className="heart-session-picker" title={t('Synced Apple workouts')}>
      {options.map(option => <Row key={option.id} icon="heart" iconTint="var(--red)" title={windowTime(option)}
        subtitle={duration((option.end - option.start) / 1000)} accessory="chevron" disabled={busy}
        onClick={() => changeLink({ session_id: option.id })} />)}
    </Section> : <p className="small muted">{t('No heart rate linked to this workout yet.')}</p>}
    {error && <p role="alert" className="small" style={{ color: 'var(--red)' }}>{error}</p>}
  </section>
}
