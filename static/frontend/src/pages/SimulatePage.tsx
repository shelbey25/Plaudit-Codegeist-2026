import Button from '@atlaskit/button/new';
import SectionMessage from '@atlaskit/section-message';
import { useCallback, useEffect, useRef, useState } from 'react';
import { READINESS_HELP, readinessText } from '../../../../shared/readiness';
import type { SimulationConfig, SimulationRunView, SimulationSetup, SimulationSummary, TechnologyDraft } from '../../../../shared/schemas/simulation';
import { Card } from '../components/Card';
import { LoadingRegion, ResultsSkeleton, TableSkeleton, useDelayed } from '../components/Loading';
import { RunProgress } from './simulation/RunProgress';
import { DataTable } from '../components/DataTable';
import { api, type ApiRequestError } from '../services/api';
import { formatDateTime } from '../utils/format';
import { CompareRuns } from './simulation/CompareRuns';
import { DraftsCard } from './simulation/Drafts';
import { DescribeCard } from './simulation/DescribeCard';
import { DEFAULT_SCHEDULE } from './simulation/inputs';
import { SimulationForm } from './simulation/SimulationForm';
import { SimulationResults } from './simulation/SimulationResults';

/** Where a form's inputs came from, so AI estimates stay labelled while unchanged. */
type Origin = { draft: TechnologyDraft; draftId?: string; fromRunId?: string };
type View = { kind: 'list' } | { kind: 'form'; config: SimulationConfig; name: string; origin?: Origin } | { kind: 'run'; id: string } | { kind: 'compare' };
const POLL_MS = 1500;
const STATUS = { queued: 'Waiting to start', running: 'Running', completed: 'Finished', failed: 'Failed', cancelled: 'Cancelled' } as const;

export function SimulatePage({
  projectId,
  importJobId,
  canAdminister,
  filtered,
  formRequests = 0,
  onLoadSample,
}: {
  projectId: string;
  importJobId: string;
  canAdminister: boolean;
  filtered: boolean;
  /** Goes up each time another page asks to start a new simulation. */
  formRequests?: number;
  onLoadSample?: () => void;
}) {
  const [setup, setSetup] = useState<SimulationSetup | null>(null);
  const [runs, setRuns] = useState<SimulationSummary[] | null>(null);
  const [drafts, setDrafts] = useState<TechnologyDraft[]>([]);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** What the AI said about the draft it just filled in, shown above the form. */
  const [filled, setFilled] = useState<{ notes: string[]; pagesUsed: string[] } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [nextRuns, nextDrafts] = await Promise.all([api.simulations(projectId), api.drafts(projectId).catch(() => [] as TechnologyDraft[])]);
      setRuns(nextRuns);
      setDrafts(nextDrafts);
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
    return { ...d, operations: { ...d.operations, schedule: d.operations.schedule ?? DEFAULT_SCHEDULE }, technology: { ...d.technology, targetStateId: d.technology.targetStateId ?? '' } } as SimulationConfig;
  };
  const finished = runs?.filter((r) => r.status === 'completed').length ?? 0;
  /** Opens the form on a draft, so its AI estimates stay tagged until changed. */
  const openDraft = (draft: TechnologyDraft) => {
    const base = fresh()!;
    setView({ kind: 'form', config: { ...base, technology: { ...base.technology, ...draft.technology, targetStateId: draft.technology.targetStateId ?? base.technology.targetStateId } }, name: draft.technology.name, origin: { draft, draftId: draft.id } });
  };
  // Older setups have no readiness; their runs fail with the same explanation instead.
  const ready = setup !== null && setup.readiness?.ready !== false;

  // Opens the form once per request from the Overview, as soon as the setup has loaded.
  const handled = useRef(0);
  useEffect(() => {
    if (formRequests <= handled.current || !setup) return;
    handled.current = formRequests;
    if (ready) setView({ kind: 'form', config: fresh()!, name: `Simulation ${(runs?.length ?? 0) + 1}` });
    else setView({ kind: 'list' });
    // fresh and runs are read at the moment of the request, not tracked.
  }, [formRequests, setup, ready]);

  return (
    <div className="stack">
      {filtered && <p className="muted">Simulations always cover all tasks in the project, whichever tag is selected above.</p>}
      {error && <SectionMessage appearance="error" title="Simulation is not available"><p>{error}</p></SectionMessage>}
      {setup?.readiness && !setup.readiness.ready && (
        <SectionMessage appearance="warning" title="Not enough history to simulate yet">
          <p>{readinessText(setup.readiness)}</p>
          <p>{READINESS_HELP}</p>
          {canAdminister && onLoadSample && !setup.sample && (
            <div className="actions">
              <Button onClick={onLoadSample}>Load sample history</Button>
            </div>
          )}
        </SectionMessage>
      )}

      {view.kind === 'list' && (
        <Card
          title="Simulations"
          subtitle="Test a technology against your own workflow before paying for a pilot. Each simulation runs the observed workflow twice, with and without it."
          action={
            ready && (
              <span className="run-actions">
                {finished >= 2 && <Button onClick={() => setView({ kind: 'compare' })}>Compare</Button>}
                <Button appearance="primary" onClick={() => setView({ kind: 'form', config: fresh()!, name: `Simulation ${(runs?.length ?? 0) + 1}` })}>
                  New simulation
                </Button>
              </span>
            )
          }
        >
          {!runs && !error && <RunsLoading />}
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
          <p className="muted list-hint">Or ask Plaudit Analyst to draft a technology from a description. Its drafts appear here for you to check.</p>
        </Card>
      )}

      {view.kind === 'list' && ready && (
        <DescribeCard
          projectId={projectId}
          onFilled={(draft, notes, pagesUsed) => {
            setFilled({ notes, pagesUsed });
            void refresh();
            openDraft(draft);
          }}
        />
      )}

      {view.kind === 'form' && filled && (
        <SectionMessage appearance="discovery" title="Filled in by AI from your description">
          <p>
            Every figure it chose is tagged AI estimate. Check each one, change what you know better, then review and run.
            {filled.pagesUsed.length > 0 ? ` It also read: ${filled.pagesUsed.join(', ')}.` : ''}
          </p>
          {filled.notes.length > 0 && (
            <ul className="limitations">
              {filled.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </SectionMessage>
      )}

      {view.kind === 'list' && setup && drafts.length > 0 && (
        <DraftsCard
          drafts={drafts}
          setup={setup}
          onReview={(draft) => {
            setFilled(null);
            openDraft(draft);
          }}
          onDelete={async (draft) => {
            try {
              await api.deleteDraft(projectId, draft.id);
            } catch (cause) {
              setError((cause as ApiRequestError).message);
            }
            await refresh();
          }}
        />
      )}

      {view.kind === 'compare' && runs && <CompareRuns projectId={projectId} runs={runs} setup={setup} onBack={() => setView({ kind: 'list' })} />}

      {view.kind === 'form' && setup && (
        <SimulationForm
          projectId={projectId}
          setup={setup}
          initial={view.config}
          initialName={view.name}
          draft={view.origin?.draft}
          busy={busy}
          onCancel={() => {
            setFilled(null);
            setView({ kind: 'list' });
          }}
          onSubmit={async (name, config) => {
            setBusy(true);
            setError(null);
            try {
              const origin = view.origin;
              const run = await api.startSimulation(projectId, name, config, origin ? { draftId: origin.draftId, fromRunId: origin.fromRunId } : {});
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
          onEdit={(run) => {
            const config = { ...run.config, operations: { ...run.config.operations, schedule: run.config.operations.schedule ?? DEFAULT_SCHEDULE } };
            const estimated = (run.aiEstimatedFields ?? []) as TechnologyDraft['aiFields'];
            const origin = estimated.length > 0 ? { draft: { id: run.id, createdAt: run.createdAt, technology: run.config.technology, description: '', aiFields: estimated }, fromRunId: run.id } : undefined;
            setView({ kind: 'form', config, name: `${run.name} (changed)`, origin });
          }}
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
      {!run && !error && <RunLoading />}
      {run && active && <RunProgress run={run} />}
      {run?.status === 'failed' && <SectionMessage appearance="error" title="The simulation failed"><p>{run.error ?? 'No reason was recorded.'}</p></SectionMessage>}
      {run?.status === 'cancelled' && <SectionMessage appearance="information" title="The simulation was cancelled"><p>Change the inputs and run it again to see results.</p></SectionMessage>}
      {run?.sampleHistory && (
        <SectionMessage appearance="discovery" title="Run on sample history">
          <p>This simulation used the invented client services desk Plaudit generated, so its results say nothing about this project. Import history and run it again for real figures.</p>
        </SectionMessage>
      )}
      {run?.status === 'completed' && run.results && <SimulationResults run={run} />}
    </div>
  );
}

/** The list of simulations, before it arrives. */
function RunsLoading() {
  const show = useDelayed(true);
  if (!show) return null;
  return (
    <LoadingRegion label="Loading saved simulations">
      <TableSkeleton rows={3} columns={4} />
    </LoadingRegion>
  );
}

/** A saved simulation, before it arrives: the shape of its results. */
function RunLoading() {
  const show = useDelayed(true);
  if (!show) return null;
  return (
    <LoadingRegion label="Loading the simulation">
      <ResultsSkeleton />
    </LoadingRegion>
  );
}
