import ProgressBar from '@atlaskit/progress-bar';
import type { SimulationRunView } from '../../../../../shared/schemas/simulation';
import { useElapsed } from '../../components/Loading';

/** Replications per batch and inputs varied, as the backend plans a run. */
const BATCH = 20;
const SENSITIVITY_INPUTS = ['how often it is right', 'how much it handles', 'its processing time', 'how much people check', 'its costs', 'the workload', 'the team size'];

export interface RunStage {
  index: number;
  label: string;
  detail: string;
}

/**
 * Where a run is, in words. The backend reports finished steps as a share of
 * all steps: batches of runs, one step per input varied, the check against
 * later history, then the write-up.
 */
export function runStage(run: Pick<SimulationRunView, 'status' | 'progress' | 'config'>): RunStage {
  const reps = run.config.run.replications;
  const batches = Math.ceil(reps / BATCH);
  const total = batches + SENSITIVITY_INPUTS.length + 2;
  const done = Math.round(run.progress * total);
  if (run.status === 'queued') return { index: -1, label: 'Waiting to start', detail: 'It starts as soon as a worker is free, usually within a few seconds.' };
  if (done < batches) {
    const runsDone = Math.min(done * BATCH, reps);
    return { index: 0, label: `Simulating ${reps} runs of ${run.config.run.days} days, with and without the technology`, detail: `${runsDone} of ${reps} runs done` };
  }
  if (done < batches + SENSITIVITY_INPUTS.length) {
    const k = done - batches;
    return { index: 1, label: 'Testing what the result depends on', detail: `Now varying ${SENSITIVITY_INPUTS[k]}, ${k + 1} of ${SENSITIVITY_INPUTS.length}` };
  }
  if (done < batches + SENSITIVITY_INPUTS.length + 1) return { index: 2, label: 'Checking the baseline against later history', detail: 'Built from earlier history, can it reproduce what came next?' };
  return { index: 3, label: 'Writing up the results', detail: 'Intervals, roles, and what else it touches' };
}

const STEPS = ['Simulate', 'Vary inputs', 'Check history', 'Write up'];

export function RunProgress({ run }: { run: SimulationRunView }) {
  const stage = runStage(run);
  const seconds = useElapsed(true);
  return (
    <section className="import-progress run-progress" aria-label="Simulation progress">
      <div className="run-progress-head">
        <strong aria-live="polite">{stage.label}</strong>
        <span className="muted">
          {Math.round(run.progress * 100)}% done{seconds >= 5 ? `, ${seconds} s so far` : ''}
        </span>
      </div>
      <ProgressBar ariaLabel="Simulation progress" value={run.progress} isIndeterminate={run.status === 'queued'} />
      <ol className="run-steps" aria-label="Stages">
        {STEPS.map((step, i) => (
          <li key={step} className={i < stage.index ? 'step-done' : i === stage.index ? 'step-now' : undefined} aria-current={i === stage.index ? 'step' : undefined}>
            {step}
          </li>
        ))}
      </ol>
      <p className="muted">{stage.detail}</p>
    </section>
  );
}
