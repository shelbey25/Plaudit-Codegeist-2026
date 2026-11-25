import Button from '@atlaskit/button/new';
import ProgressBar from '@atlaskit/progress-bar';
import SectionMessage from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { useCallback, useEffect, useState } from 'react';
import type { SimulationConfig, SimulationRunView, SimulationSetup, SimulationSummary } from '../../../../shared/schemas/simulation';
import { Card } from '../components/Card';
import { DataTable } from '../components/DataTable';
import { api, type ApiRequestError } from '../services/api';
import { formatDateTime } from '../utils/format';
import { SimulationForm } from './simulation/SimulationForm';
import { SimulationResults } from './simulation/SimulationResults';

type View = { kind: 'list' } | { kind: 'form'; config: SimulationConfig; name: string } | { kind: 'run'; id: string };
const POLL_MS = 1500;
const STATUS = { queued: 'Waiting to start', running: 'Running', completed: 'Finished', failed: 'Failed', cancelled: 'Cancelled' } as const;

export function SimulatePage({ projectId, importJobId, canAdminister, filtered }: { projectId: string; importJobId: string; canAdminister: boolean; filtered: boolean }) {
  const [setup, setSetup] = useState<SimulationSetup | null>(null);
  const [runs, setRuns] = useState<SimulationSummary[] | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setRuns(await api.simulations(projectId));
    } catch (cause) {
      setError((cause as ApiRequestError).message);
    }
  }, [projectId]);

  useEffect(() => {
    let stopped = false;
    setSetup(null);
    setError(null);
    api.simulationSetup(projectId).then(
      (next) => !stopped && setSetup(next),
      (cause: ApiRequestError) => !stopped && setError(cause.message),
    );
    void refresh();
    return () => {
      stopped = true;
    };
  }, [projectId, importJobId, refresh]);

  const fresh = (): SimulationConfig | null => {
    if (!setup) return null;
    const d = setup.defaults;
    return { ...d, technology: { ...d.technology, targetStateId: d.technology.targetStateId ?? '' } } as SimulationConfig;
  };

  return (
    <div className="stack">
      {filtered && <p className="muted">Simulations always cover all tasks in the project, whichever tag is selected above.</p>}
      {error && <SectionMessage appearance="error" title="Simulation is not available"><p>{error}</p></SectionMessage>}

      {view.kind === 'list' && (
        <Card
          title="Simulations"
          subtitle="Test a technology against your own workflow before paying for a pilot. Each simulation runs the observed workflow twice, with and without it."
          action={setup && <Button appearance="primary" onClick={() => setView({ kind: 'form', config: fresh()!, name: `Simulation ${(runs?.length ?? 0) + 1}` })}>New simulation</Button>}
        >
          {!runs && !error && <Spinner label="Loading" />}
          {runs && (
            <DataTable
              label="Simulations"
              rows={runs}
              rowKey={(r) => r.id}
              stack="medium"
              pageSize={30}
              empty={<p className="muted">No simulations yet. Start one to compare your workflow with and without a technology.</p>}
              columns={[
                { key: 'name', label: 'Name', heading: true, cell: (r) => <button type="button" className="link-button" onClick={() => setView({ kind: 'run', id: r.id })}>{r.name}</button> },
                { key: 'status', label: 'Status', cell: (r) => (r.status === 'running' ? `Running, ${Math.round(r.progress * 100)}%` : STATUS[r.status]) },
                { key: 'headline', label: 'Result', cell: (r) => r.headline ?? '' },
                { key: 'created', label: 'Started', nowrap: true, cell: (r) => formatDateTime(r.createdAt) },
              ]}
            />
          )}
        </Card>
      )}

      {view.kind === 'form' && setup && (
        <SimulationForm
          setup={setup}
          initial={view.config}
          initialName={view.name}
          busy={busy}
          onCancel={() => setView({ kind: 'list' })}
          onSubmit={async (name, config) => {
            setBusy(true);
            setError(null);
            try {
              const run = await api.startSimulation(projectId, name, config);
              await refresh();
              setView({ kind: 'run', id: run.id });
            } catch (cause) {
              setError((cause as ApiRequestError).message);
            } finally {
              setBusy(false);
            }
          }}
        />
      )}

      {view.kind === 'run' && (
        <RunView
          projectId={projectId}
          runId={view.id}
          canAdminister={canAdminister}
          onBack={() => {
            void refresh();
            setView({ kind: 'list' });
          }}
          onEdit={(run) => setView({ kind: 'form', config: run.config, name: `${run.name} (changed)` })}
          onDeleted={() => {
            void refresh();
            setView({ kind: 'list' });
          }}
        />
      )}
    </div>
  );
}

function RunView({ projectId, runId, canAdminister, onBack, onEdit, onDeleted }: { projectId: string; runId: string; canAdminister: boolean; onBack: () => void; onEdit: (run: SimulationRunView) => void; onDeleted: () => void }) {
  const [run, setRun] = useState<SimulationRunView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const next = await api.simulation(projectId, runId);
        if (stopped) return;
        setRun(next);
        if (next.status === 'queued' || next.status === 'running') timer = setTimeout(load, POLL_MS);
      } catch (cause) {
        if (!stopped) setError((cause as ApiRequestError).message);
      }
    };
    void load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [projectId, runId]);

  const active = run?.status === 'queued' || run?.status === 'running';
  return (
    <div className="stack">
      <div className="run-head">
        <Button appearance="subtle" onClick={onBack}>All simulations</Button>
        {run && <h2 className="run-title">{run.name}</h2>}
        <span className="run-actions">
          {run && !active && <Button onClick={() => onEdit(run)}>Change inputs and run again</Button>}
          {run && active && <Button onClick={() => void api.cancelSimulation(projectId, runId)}>Cancel</Button>}
          {run && canAdminister && !active && (
            <Button appearance="subtle" onClick={async () => { await api.deleteSimulation(projectId, runId); onDeleted(); }}>Delete</Button>
          )}
        </span>
      </div>
      {error && <SectionMessage appearance="error" title="This simulation could not be loaded"><p>{error}</p></SectionMessage>}
      {!run && !error && <div className="centered"><Spinner size="large" label="Loading" /></div>}
      {run && active && (
        <section className="import-progress" aria-live="polite" aria-label="Simulation progress">
          <strong>{run.status === 'queued' ? 'Waiting to start' : `Running ${run.config.run.replications} simulated months, ${Math.round(run.progress * 100)}% done`}</strong>
          <ProgressBar ariaLabel="Simulation progress" value={run.progress} isIndeterminate={run.status === 'queued'} />
        </section>
      )}
      {run?.status === 'failed' && <SectionMessage appearance="error" title="The simulation failed"><p>{run.error ?? 'No reason was recorded.'}</p></SectionMessage>}
      {run?.status === 'cancelled' && <SectionMessage appearance="information" title="The simulation was cancelled"><p>Change the inputs and run it again to see results.</p></SectionMessage>}
      {run?.status === 'completed' && run.results && <SimulationResults run={run} />}
    </div>
  );
}
