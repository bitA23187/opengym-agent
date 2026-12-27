import { useMemo, useState } from 'react'
import BodyMap from './BodyMap.jsx'
import Icon from './Icon.jsx'
import { formatDaysSince } from './TrainingWeek.jsx'
import { Segmented } from './ui.jsx'
import { t } from '../lib/i18n.js'
import { fmtNum, todayISO } from '../lib/format.js'
import { bodyweightKgOf } from '../lib/bodyweight.js'
import { fmtRecoveryShort } from '../lib/recovery-view.js'
import { FATIGUE_THRESHOLDS, trainingRecency } from '../lib/training-recency.js'

const STATE_LABELS = { ready: 'Ready', recovering: 'Recovering', fatigued: 'Fatigued' }

function Suggestions({ candidates, recovering }) {
  return <section className="card plan-recent-candidates" aria-label={t('Suggested today')}>
    <h2>{t('Suggested today')}</h2>
    {candidates.length > 0
      ? <ul className="plan-candidate-list">{candidates.map(item => <li key={item.id} data-candidate={item.id}>
        <strong>{t(item.label)}</strong>
        <span className="small muted">{formatDaysSince(item.daysSince)}</span>
      </li>)}</ul>
      : <p className="small muted">{t('Your recently trained muscle groups are still recovering or were already trained today.')}</p>}
    {recovering.length > 0 && <div className="plan-recovering">
      <span className="small muted">{t('Still recovering')}</span>
      <div className="mchips">{recovering.map(item => <span key={item.id} className={'mchip is-' + item.state}>
        {t(item.label)}{item.toReadyMs ? ` · ${fmtRecoveryShort(item.toReadyMs)}` : ''}
      </span>)}</div>
    </div>}
  </section>
}

function GroupTable({ groups, maxSets }) {
  return <table className="plan-groups">
    <tbody>{groups.map(item => <tr key={item.id} data-group={item.id}>
      <th scope="row"><span className={'plan-state-dot is-' + item.state} role="img" aria-label={t(STATE_LABELS[item.state])} />{t(item.label)}</th>
      <td className="plan-groups-bar">{item.recentSets > 0 && <i style={{ width: Math.round(item.recentSets / maxSets * 100) + '%' }} />}</td>
      <td className="plan-groups-sets">{item.recentSets > 0 && t('{0} sets', fmtNum(item.recentSets))}</td>
      <td>{formatDaysSince(item.daysSince)}</td>
    </tr>)}</tbody>
  </table>
}

export default function RecentTraining({ S }) {
  const [mapMode, setMapMode] = useState('recent')
  const today = todayISO()
  const bodyweightKg = useMemo(() => bodyweightKgOf(S), [S.bodyweight, S.unit])
  const summary = useMemo(
    () => trainingRecency(S.workouts || [], Date.now(), today, { bodyweightKg, unit: S.unit }),
    [S.workouts, today, bodyweightKg, S.unit],
  )

  if (!summary.hasHistory) {
    return <div className="empty plan-recent-empty">
      <div className="ico"><Icon name="chart" /></div>
      {t('No recent workouts yet.')}
    </div>
  }

  const { recentTrained } = summary
  const groups = [...recentTrained, ...summary.allGroups.filter(item => !(item.recentSets > 0))]
  const fatigue = mapMode === 'fatigue'

  return <>
    <Suggestions candidates={summary.candidates} recovering={summary.recovering} />
    <section className="card plan-recent-week" aria-label={t('Last 7 days')}>
      <div className="row between plan-recent-head">
        <h2>{t('Last 7 days')}</h2>
        <Segmented className="seg-inline" value={mapMode} onChange={setMapMode}
          options={[{ value: 'recent', label: t('Volume') }, { value: 'fatigue', label: t('Fatigue') }]} />
      </div>
      <BodyMap load={fatigue ? summary.bodyMapFatigue : summary.bodyMapRecent} thresholds={fatigue ? FATIGUE_THRESHOLDS : undefined}
        body={S.body || 'male'} className={'plan-recent-map' + (fatigue ? ' hm-fatigue' : '')} />
      <GroupTable groups={groups} maxSets={recentTrained[0]?.recentSets || 1} />
      <div className="plan-state-legend" aria-hidden="true">{Object.entries(STATE_LABELS).map(([state, label]) =>
        <span key={state}><span className={'plan-state-dot is-' + state} />{t(label)}</span>)}</div>
    </section>
  </>
}
