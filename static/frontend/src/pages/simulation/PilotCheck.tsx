import Textfield from '@atlaskit/textfield';
import { useId, useState } from 'react';
import type { SimulationRunView } from '../../../../../shared/schemas/simulation';
import { wilson } from '../../../../../shared/wilson';
import { Card } from '../../components/Card';
import { Takeaway } from '../../components/Takeaway';
import { formatPercent } from '../../utils/format';

const percent = (n: number) => `${(100 * n).toFixed(1)}%`;

/** Aggregate counts stay in this view. A pilot check never changes a saved recommendation. */
export function PilotCheck({ run, threshold }: { run: SimulationRunView; threshold: number }) {
  const id = useId();
  const [reviewed, setReviewed] = useState('');
  const [correct, setCorrect] = useState('');
  const n = Number(reviewed);
  const k = Number(correct);
  const valid = Number.isSafeInteger(n) && n >= 1 && Number.isSafeInteger(k) && k >= 0 && k <= n;
  const [low, high] = valid ? wilson(k, n) : [0, 1];
  const { technology, operations } = run.config;
  return (
    <Card title="Check pilot accuracy" subtitle="Use an independent, representative sample of cases the tool handled. Count a case as correct only if the original output met your quality standard.">
      <p>
        The model assumes <strong>{formatPercent(technology.successRate)} accuracy</strong> and estimates first-year break-even near <strong>{percent(threshold)}</strong>.
        It assumes {formatPercent(technology.adoptionRate)} of eligible cases are handled and {formatPercent(operations.savingsRealization)} of released hours become savings.
      </p>
      {run.sampleHistory && <p className="capacity-note">Practice on sample history. Use a simulation from your own project before evaluating an actual pilot.</p>}
      <div className="form-grid">
        <div className="field">
          <label htmlFor={id + '-n'}>Cases reviewed</label>
          <Textfield id={id + '-n'} type="number" min={1} step={1} value={reviewed} onChange={(e) => setReviewed(e.currentTarget.value)} />
        </div>
        <div className="field">
          <label htmlFor={id + '-k'}>Correct on first attempt</label>
          <Textfield id={id + '-k'} type="number" min={0} step={1} max={n || undefined} value={correct} onChange={(e) => setCorrect(e.currentTarget.value)} />
        </div>
      </div>
      <div role="status">
        {reviewed && correct && (valid ? (
          <Takeaway tone={low > threshold ? 'good' : high < threshold ? 'warning' : 'neutral'}
            next={low > threshold ? 'Accuracy clears the modeled threshold. Check actual time saved and costs before expanding.'
              : high < threshold ? 'Accuracy falls short of the modeled threshold. Review the errors and test a revised proposal.'
              : 'The interval includes break-even. Review more cases before deciding.'}>
            {percent(k / n)} correct. The 95% Wilson interval for accuracy is {percent(low)} to {percent(high)}.
          </Takeaway>
        ) : <p className="scope-problem">Enter whole counts with at least one reviewed case and between zero and that many correct cases.</p>)}
      </div>
      <p className="muted">This interval covers sampling uncertainty in accuracy. It assumes independent cases and holds the financial model fixed. Counts stay on this screen and clear when you leave.</p>
    </Card>
  );
}
