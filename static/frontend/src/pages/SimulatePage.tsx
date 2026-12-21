import Button from '@atlaskit/button/new';
import { BackButton } from './simulation/BackButton';
import SectionMessage from '@atlaskit/section-message';
import { useCallback, useEffect, useRef, useState } from 'react';
import { sampleScenarios } from '../../../../shared/sampleScenarios';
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
type View = { kind: 'list' } | { kind: 'form'; config: SimulationConfig; review?: boolean; origin?: Origin } | { kind: 'run'; id: string } | { kind: 'compare'; selected?: string };
const POLL_MS = 1500;
const STATUS = { queued: 'Waiting to start', running: 'Running', completed: 'Finished', failed: 'Failed', cancelled: 'Cancelled' } as const;

export function SimulatePage({
  projectId,
  importJobId,
  canAdminister,
  filtered,
  startRequests = 0,
  onLoadSample,
}: {
  projectId: string;
  importJobId: string;
  canAdminister: boolean;
  filtered: boolean;
  /** Goes up each time another page asks to test a technology: this page then shows its start. */
  startRequests?: number;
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
  const examples = setup ? sampleScenarios(setup) : [];
  const finished = runs?.filter((r) => r.status === 'completed').length ?? 0;
  /** Opens the form on a draft, so its AI estimates stay tagged until changed. */
  const openDraft = (draft: TechnologyDraft) => {
    const base = fresh()!;
    setView({ kind: 'form', config: { ...base, technology: { ...base.technology, ...draft.technology, targetStateId: draft.technology.targetStateId ?? base.technology.targetStateId } }, origin: { draft, draftId: draft.id } });
  };
  // Older setups have no readiness; their runs fail with the same explanation instead.
  const ready = setup !== null && setup.readiness?.ready !== false;

  // Returns to the start once per request from the Overview, wherever the person had got to.
  const handled = useRef(0);
  useEffect(() => {
    if (startRequests <= handled.current) return;
    handled.current = startRequests;
    setView({ kind: 'list' });
  }, [startRequests]);

  return (
    <div className={view.kind === 'list' ? 'stack sim-list' : 'stack'}>
      {filtered && <p className="muted">Simulations cover the whole project, whatever the filter.</p>}
      {error && <SectionMessage appearance="error" title="Simulation is not available"><p>{error}</p></SectionMessage>}
      {setup?.readiness && !setup.readiness.ready && (
        <SectionMessage appearance="warning" title="Not enough history to simulate yet">
          <p>{readinessText(setup.readiness)}</p>
          <p>{READINESS_HELP}</p>
          {canAdminister && onLoadSample && !setup.sample && (
            <div className="actions">
              <Button appearance="primary" onClick={onLoadSample}>Load sample history</Button>
            </div>
          )}
        </SectionMessage>
      )}

      {view.kind === 'list' && examples.length > 0 && (
        <section className="examples" aria-labelledby="examples-heading">
          <h2 id="examples-heading" className="card-title">Which tool earns a pilot?</h2>
          <p className="muted">Choose a scenario to review and edit. Run both drafting examples to see how accuracy changes the decision.</p>
          <div className="example-grid">
            {examples.map(({ id, title, config }) => {
              const t = config.technology;
              return (
                <button key={id} type="button" className="example" onClick={() => {
                  setFilled(null);
                  setView({ kind: 'form', config, review: true });
                }}>
                  <span className="example-label">{title}</span>
                  <strong>{t.name}</strong>
                  <span>{Math.round(t.successRate * 100)}% accuracy · ${t.monthlyCost}/month</span>
                  <span className="muted">{id === 'realistic' ? 'More review, complaints and training' : t.mode === 'assist' ? 'Speeds up work in progress' : 'Automates triage'}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}
      {view.kind === 'list' && ready && setup?.aiFillEnabled === false && (
        <Card title="Test a technology">
          <Button onClick={() => setView({ kind: 'form', config: fresh()! })}>Start from a blank form</Button>
        </Card>
      )}
      {view.kind === 'list' && ready && setup?.aiFillEnabled !== false && (
        <DescribeCard
          projectId={projectId}
          onFilled={(draft, notes, pagesUsed) => {
            setFilled({ notes, pagesUsed });
            void refresh();
            openDraft(draft);
          }}
          onBlank={() => {
            setFilled(null);
            setView({ kind: 'form', config: fresh()! });
          }}
        />
      )}

      {view.kind === 'list' && (!runs || runs.length > 0) && (
        <Card
          title="Your simulations"
          subtitle="Each runs your workflow with and without the technology."
          action={finished >= 2 ? <Button onClick={() => setView({ kind: 'compare' })}>Compare</Button> : undefined}
        >
          {!runs && !error && <RunsLoading />}
          {runs && (
            <DataTable
              label="Simulations"
              rows={runs}
              rowKey={(r) => r.id}
              stack="medium"
              pageSize={30}
              columns={[
                { key: 'name', label: 'Name', heading: true, cell: (r) => <button type="button" className="link-button" onClick={() => setView({ kind: 'run', id: r.id })}>{r.name}</button> },
                { key: 'status', label: 'Status', cell: (r) => (r.status === 'running' ? `Running, ${Math.round(r.progress * 100)}%` : STATUS[r.status]) },
                { key: 'headline', label: 'Result', cell: (r) => (
                  <>
                    {r.sampleHistory && <strong>Sample history · </strong>}
                    {!r.sampleHistory && r.importJobId && setup && r.importJobId !== setup.importJobId && <strong>Earlier import · </strong>}
                    {r.headline ?? ''}
                  </>
                ) },
                { key: 'created', label: 'Started', nowrap: true, cell: (r) => formatDateTime(r.createdAt) },
              ]}
            />
          )}
        </Card>
      )}

      {/* What Fill in with AI left out, and what it read, are in the banner above the form. */}

      {view.kind === 'list' && setup && drafts.length > 0 && (
        <DraftsCard
          drafts={drafts}
          setup={setup}
          onEdit={(draft) => {
            setFilled(null);
            openDraft(draft);
          }}
        />
      )}

      {view.kind === 'compare' && runs && <CompareRuns projectId={projectId} runs={runs} selected={view.selected} setup={setup} onBack={() => setView({ kind: 'list' })} />}

      {view.kind === 'form' && setup && (
        <SimulationForm
          projectId={projectId}
          setup={setup}
          initial={view.config}
          existingNames={runs?.map((run) => run.name) ?? []}
          reviewFirst={view.review}
          draft={view.origin?.draft}
          filled={filled}
          busy={busy}
          onCancel={() => {
            setFilled(null);
            setView({ kind: 'list' });
          }}
          onDeleteDraft={
            view.origin?.draftId
              ? async () => {
                  const draftId = view.origin!.draftId!;
                  try {
                    await api.deleteDraft(projectId, draftId);
                  } catch (cause) {
                    setError((cause as ApiRequestError).message);
                  }
                  setFilled(null);
                  setView({ kind: 'list' });
                  await refresh();
                }
              : undefined
          }
          onSubmit={async (name, config) => {
            setBusy(true);
            setError(null);
            try {
              const origin = view.origin;
              const run = await api.startSimulation(projectId, name, config, { importJobId: setup.importJobId, draftId: origin?.draftId, fromRunId: origin?.fromRunId });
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
          sampleNow={setup?.sample ?? false}
          importJobId={setup?.importJobId}
          onCompare={runs?.some((r) => r.status === 'completed' && r.id !== view.id) ? (run) => {
            // The list may still show this run as queued until we leave the result.
            setRuns((list) => [run, ...(list ?? []).filter((r) => r.id !== run.id)]);
            setView({ kind: 'compare', selected: run.id });
          } : undefined}
          canAdminister={canAdminister}
          onBack={() => {
            void refresh();
            setView({ kind: 'list' });
          }}
          onEdit={(run) => {
            const config = { ...run.config, operations: { ...run.config.operations, schedule: run.config.operations.schedule ?? DEFAULT_SCHEDULE } };
            const estimated = (run.aiEstimatedFields ?? []) as TechnologyDraft['aiFields'];
            const origin = estimated.length > 0 ? { draft: { id: run.id, createdAt: run.createdAt, technology: run.config.technology, description: '', aiFields: estimated }, fromRunId: run.id } : undefined;
            setFilled(null);
            setView({ kind: 'form', config, origin });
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

function RunView({ projectId, runId, sampleNow, importJobId, canAdminister, onBack, onEdit, onDeleted, onCompare }: {
  projectId: string;
  runId: string;
  sampleNow: boolean;
  importJobId?: string;
  canAdminister: boolean;
  onBack: () => void;
  onEdit: (run: SimulationRunView) => void;
  onDeleted: () => void;
  onCompare?: (run: SimulationRunView) => void;
}) {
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
        <BackButton onClick={onBack}>All simulations</BackButton>
        {run && <h2 className="run-title">{run.name}</h2>}
        <span className="run-actions">
          {run?.status === 'completed' && onCompare && <Button onClick={() => onCompare(run)}>Compare runs</Button>}
          {run && !active && run.importJobId === importJobId && <Button appearance="primary" onClick={() => onEdit(run)}>Change inputs and run again</Button>}
          {run && active && <Button onClick={() => void api.cancelSimulation(projectId, runId)}>Cancel</Button>}
          {run && canAdminister && !active && (
            <Button onClick={async () => { await api.deleteSimulation(projectId, runId); onDeleted(); }}>Delete</Button>
          )}
        </span>
      </div>
      {error && <SectionMessage appearance="error" title="This simulation could not be loaded"><p>{error}</p></SectionMessage>}
      {!run && !error && <RunLoading />}
      {run && active && <RunProgress run={run} />}
      {run?.status === 'failed' && <SectionMessage appearance="error" title="The simulation failed"><p>{run.error ?? 'No reason was recorded.'}</p></SectionMessage>}
      {run?.status === 'cancelled' && <SectionMessage appearance="information" title="The simulation was cancelled"><p>Change the inputs and run it again to see results.</p></SectionMessage>}
      {/* The page already says when everything is sample; this matters once real history replaces it. */}
      {run?.sampleHistory && !sampleNow && (
        <SectionMessage appearance="discovery" title="Run on sample history">
          <p>For a project decision, start a new simulation with your own history and assumptions.</p>
        </SectionMessage>
      )}
      {run && importJobId && run.importJobId !== importJobId && !(run.sampleHistory && !sampleNow) && (
        <SectionMessage appearance="information" title="Earlier project history">
          <p>This result uses a previous import. Start a new simulation to use the current activities and staffing assumptions.</p>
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
