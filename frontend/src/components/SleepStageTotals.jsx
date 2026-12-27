import { t } from '../lib/i18n.js'
import { SLEEP_STAGES } from '../lib/sleep-chart.js'
import { sleepDuration } from '../lib/sleep-overview.js'
import './SleepStages.css'

// Time per stage, optionally led by a bar showing each stage's share of the night.
export default function SleepStageTotals({ minutes, bar = false }) {
  const stages = SLEEP_STAGES.filter(([key]) => key !== 'asleepUnspecified' || minutes[key] > 0)
  return <>
    {bar && <div className="sleep-share" aria-hidden="true">
      {stages.map(([key]) => minutes[key] > 0 && <span key={key} className={`sleep-${key}`} style={{ flexGrow: minutes[key] }} />)}
    </div>}
    <dl className="sleep-stage-totals">{stages.map(([key, label]) => <div key={key}>
      <dt><i className={`sleep-${key}`} />{t(label)}</dt><dd>{sleepDuration(minutes[key] || 0)}</dd>
    </div>)}</dl>
  </>
}
