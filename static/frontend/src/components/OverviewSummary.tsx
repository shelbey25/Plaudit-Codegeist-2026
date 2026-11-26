import Button from '@atlaskit/button/new';
import Lozenge from '@atlaskit/lozenge';
import SectionMessage from '@atlaskit/section-message';
import { useEffect, useState } from 'react';
import { READINESS_HELP, readinessText } from '../../../../shared/readiness';
import type { ObservationSnapshot, SimulationReadiness } from '../../../../shared/schemas/api';
import type { SimulationSummary } from '../../../../shared/schemas/simulation';
import { api } from '../services/api';
import { formatCount, formatDate, formatDateTime } from '../utils/format';
import { findings, headline } from '../utils/insights';
import { SkeletonLine } from './Loading';

/**
 * The answer first: how long work takes, where time goes, whether the backlog
 * is growing, and whether this history can be simulated yet.
 */
export function OverviewSummary({
  snapshot,
  scope,
  readiness,
  canAdminister,
  onCreateSimulation,
  onLoadSample,
}: {
  snapshot: ObservationSnapshot;
  scope: string | null;
  /** For the whole project, since simulations always cover all of it. */
  readiness: SimulationReadiness | undefined;
  canAdminister: boolean;
  onCreateSimulation: () => void;
  onLoadSample: () => void;
}) {
  const runs = useSimulations(snapshot.projectId, snapshot.importJobId);
  const t = snapshot.totals;
  return (
    <section className="card summary" aria-labelledby="summary-title">
      <div className="summary-head">
        <h2 id="summary-title" className="summary-kicker">Summary</h2>
        <p className="summary-meta muted">
          {formatDate(snapshot.window.from)} to {formatDate(snapshot.window.to)}, {formatCount(t.cases)} issues, {formatCount(t.transitions)} status changes. Synced {formatDateTime(snapshot.generatedAt)}.
        </p>
      </div>
      {scope && (
        <p className="summary-scope">
          <strong>Showing only </strong>
          <span>{`Tasks ${scope}`}</span>
        </p>
      )}
      <p className="summary-headline">{headline(snapshot)}</p>
      <dl className="findings">
        {findings(snapshot).map((f) => (
          <div key={f.key} className={`finding finding-${f.tone}`}>
            <dt>{f.label}</dt>
            <dd>{f.text}</dd>
          </div>
        ))}
      </dl>

      <div className="summary-foot">
        {readiness && !readiness.ready ? (
          <SectionMessage appearance="warning" title="Not enough history to simulate yet">
            <p>{readinessText(readiness)}</p>
            <p>{READINESS_HELP}</p>
            {canAdminister && !snapshot.sample && (
              <div className="actions">
                <Button onClick={onLoadSample}>Load sample history</Button>
              </div>
            )}
          </SectionMessage>
        ) : (
          <div className="summary-cta">
            <div className="summary-cta-text">
              {readiness && (
                <span className="summary-ready">
                  <Lozenge appearance="success">Ready to simulate</Lozenge>
                  <span className="muted">{formatCount(readiness.measuredVisits)} steps timed from start to finish.</span>
                </span>
              )}
              {runs === null ? (
                <span role="status" aria-label="Checking saved simulations">
                  <SkeletonLine size="small" width="min(22em, 100%)" />
                </span>
              ) : (
                <span className="muted fade-in">{simulationsText(runs)}</span>
              )}
            </div>
            <Button appearance="primary" onClick={onCreateSimulation}>
              Create simulation
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

function simulationsText(runs: SimulationSummary[] | 'error'): string {
  if (runs === 'error') return 'Saved simulations are on the Simulate tab.';
  if (runs.length === 0) return 'No simulations yet. A simulation tests a technology against this workflow before you pay for a pilot.';
  const latest = runs.find((r) => r.status === 'completed');
  return `${formatCount(runs.length)} ${runs.length === 1 ? 'simulation' : 'simulations'} saved.${latest ? ` Latest finished, "${latest.name}": ${latest.headline ?? 'see the Simulate tab'}.` : ''}`;
}

function useSimulations(projectId: string, importJobId: string): SimulationSummary[] | null | 'error' {
  const [runs, setRuns] = useState<SimulationSummary[] | null | 'error'>(null);
  useEffect(() => {
    let stopped = false;
    setRuns(null);
    api.simulations(projectId).then(
      (next) => !stopped && setRuns(next),
      () => !stopped && setRuns('error'),
    );
    return () => {
      stopped = true;
    };
  }, [projectId, importJobId]);
  return runs;
}
