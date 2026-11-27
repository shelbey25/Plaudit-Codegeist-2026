import Button from '@atlaskit/button/new';
import SectionMessage from '@atlaskit/section-message';
import Tabs, { Tab, TabList, TabPanel } from '@atlaskit/tabs';
import { useEffect, useRef, useState } from 'react';
import { AskAnalyst } from './components/AskAnalyst';
import { DeleteDataDialog } from './components/DeleteDataDialog';
import { CardSkeleton, LoadingRegion, OverviewSkeleton, SkeletonLine, useDelayed, UpdatingNote } from './components/Loading';
import { DEFAULT_PERIOD, ImportButton, importRange, PeriodPage, periodLabel, type Period } from './components/ImportControls';
import { ImportStatus } from './components/ImportStatus';
import { ScopeField } from './components/Picker';
import { ProjectPage, projectLabel } from './components/ProjectPicker';
import { TaskPage, taskScopeLabel } from './components/TaskPicker';
import { useGroup } from './hooks/useGroup';
import { isRunning, useOverview } from './hooks/useOverview';
import { LifecyclePage } from './pages/LifecyclePage';
import { SimulatePage } from './pages/SimulatePage';
import { OverviewPage } from './pages/OverviewPage';
import { WorkflowPage } from './pages/WorkflowPage';
import { api, ApiRequestError } from './services/api';
import { formatDate } from './utils/format';

const TABS = ['Overview', 'Workflow', 'Lifecycles', 'Simulate'] as const;
/** Matches the backend's sample period. */
const SAMPLE_DAYS = 90;

/** How the scope reads after "tasks". */
const SCOPE = { tag: 'tagged', type: 'of type', component: 'in component', request_type: 'of request type' } as const;

/** Project, period, and tasks are each chosen on a page of their own. */
type Picker = 'project' | 'period' | 'tasks';

export function App() {
  const [projectId, setProjectId] = useState<string>();
  const { data, error, loading, refresh, setImportJob } = useOverview(projectId);
  const [actionError, setActionError] = useState<string | null>(null);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<'closed' | 'open' | 'busy'>('closed');
  const [tab, setTab] = useState(0);
  // Counts requests from the Overview to open a new simulation form.
  const [startRequests, setStartRequests] = useState(0);
  const [period, setPeriod] = useState<Period>(DEFAULT_PERIOD);
  const [picking, setPicking] = useState<Picker | null>(null);
  const pickerButtons = { project: useRef<HTMLButtonElement>(null), period: useRef<HTMLButtonElement>(null), tasks: useRef<HTMLButtonElement>(null) };
  // Back from a picker page, focus returns to the button that opened it.
  const openedFrom = useRef<Picker | null>(null);
  useEffect(() => {
    if (picking !== null || !openedFrom.current) return;
    pickerButtons[openedFrom.current].current?.focus();
    openedFrom.current = null;
  }, [picking]);
  const openPicker = (which: Picker) => {
    openedFrom.current = which;
    setPicking(which);
  };
  const closePicker = () => setPicking(null);

  const attempt = async (action: () => Promise<void>) => {
    setActionError(null);
    try {
      await action();
    } catch (cause) {
      setActionError((cause as ApiRequestError).message);
    }
  };

  const project = data?.project ?? null;
  const job = data?.importJob ?? null;
  const running = isRunning(job);
  const canAdminister = data?.permissions.canAdminister ?? false;
  const projectSnapshot = data?.snapshot ?? null;
  const { detail, error: groupError } = useGroup(project?.id, groupId, projectSnapshot?.importJobId);
  // Until a tag's results arrive, nothing is shown in their place.
  const snapshot = groupId ? (detail?.snapshot ?? null) : projectSnapshot;
  const selected = data?.groups?.groups.find((group) => group.id === groupId) ?? null;
  const scope = selected ? `${SCOPE[selected.kind]} "${selected.name}"` : 'all tasks';
  // Placeholders only for waits long enough to notice; figures already shown stay readable while they refresh.
  const firstLoad = useDelayed(loading && !data && !error);
  const updating = useDelayed(loading && data !== null, 400);
  const groupLoading = useDelayed(groupId !== null && !detail && !groupError, 150);
  const loadSample = () => attempt(async () => setImportJob(await api.loadSampleHistory(project!.id)));
  const testTechnology = () => {
    setTab(TABS.indexOf('Simulate'));
    setStartRequests((n) => n + 1);
  };

  return (
    <main className="app">
      {__PLAUDIT_PREVIEW__ && (
        <div className="preview-banner" role="note">
          Local preview. This is synthetic data and is not connected to Jira.
        </div>
      )}
      <header className="app-header">
        <div className="app-title">
          <h1>Plaudit</h1>
          <p className="muted">Observed workflow history, before any technology is modeled.</p>
        </div>
        <div className="header-actions">
          {projectSnapshot && <AskAnalyst projectKey={projectSnapshot.projectKey} tag={selected?.name ?? null} onError={setActionError} />}
          <ImportButton
            canImport={canAdminister}
            busy={running || !project}
            hasData={projectSnapshot !== null}
            onImport={() => attempt(async () => setImportJob(await api.startImport({ projectId: project!.id, ...importRange(period) })))}
          />
        </div>
      </header>

      {picking === 'project' && (
        <ProjectPage
          current={project}
          onBack={closePicker}
          onChoose={(id) => {
            if (id !== project?.id) {
              setGroupId(null);
              setProjectId(id);
            }
            closePicker();
          }}
        />
      )}
      {picking === 'period' && (
        <PeriodPage
          period={period}
          coverage={projectSnapshot ? `${formatDate(projectSnapshot.window.from)} to ${formatDate(projectSnapshot.window.to)}` : null}
          onBack={closePicker}
          onChoose={(next) => {
            setPeriod(next);
            closePicker();
          }}
        />
      )}
      {picking === 'tasks' && data?.groups && (
        <TaskPage
          index={data.groups}
          selected={selected}
          onBack={closePicker}
          onChoose={(id) => {
            setGroupId(id);
            closePicker();
          }}
        />
      )}
      {/* Hidden rather than removed while a picker is open, so Back returns to exactly where the person was. */}
      <div className="app-main" hidden={picking !== null}>
      <div className="scope-bar" role="group" aria-label="What Plaudit shows">
        <ScopeField id="scope-project" label="Project" value={project ? projectLabel(project) : loading ? 'Loading…' : 'Choose a project'} onOpen={() => openPicker('project')} buttonRef={pickerButtons.project} />
        {canAdminister && <ScopeField id="scope-period" label="Period to import" value={periodLabel(period)} onOpen={() => openPicker('period')} buttonRef={pickerButtons.period} disabled={running} />}
        {projectSnapshot &&
          (data?.groups ? (
            <ScopeField id="scope-tasks" label="Show tasks with" value={taskScopeLabel(selected)} onOpen={() => openPicker('tasks')} buttonRef={pickerButtons.tasks} />
          ) : (
            <p className="muted scope-note">Import again to look at tasks by tag. This import was made before tags were supported.</p>
          ))}
        {selected && (
          <Button appearance="subtle" onClick={() => setGroupId(null)}>
            Show all tasks
          </Button>
        )}
        {updating && <UpdatingNote label="Updating figures" />}
      </div>

      {error && (
        <SectionMessage appearance="error" title="This project could not be loaded">
          <p>{error.message}</p>
          <Button onClick={() => void refresh()}>Try again</Button>
        </SectionMessage>
      )}
      {actionError && (
        <SectionMessage appearance="error" title="That did not work">
          <p>{actionError}</p>
        </SectionMessage>
      )}
      {job && (
        <ImportStatus
          job={job}
          canCancel={canAdminister}
          onCancel={() => attempt(async () => void (await api.cancelImport(project!.id)))}
        />
      )}

      {firstLoad && (
        <LoadingRegion label="Loading this project's workflow">
          <div className="stack">
            <div className="sk-inline">
              <SkeletonLine width="110px" size="small" />
              <SkeletonLine width="min(340px, 60%)" size="heading" />
            </div>
            <div className="sk-inline sk-tabs">
              {[72, 72, 80, 64].map((w, i) => (
                <SkeletonLine key={i} width={`${w}px`} size="small" />
              ))}
            </div>
            <OverviewSkeleton />
          </div>
        </LoadingRegion>
      )}

      {data && !projectSnapshot && !running && (
        <section className="empty">
          <h2>No history imported for {project!.name}</h2>
          <p>
            Plaudit reads issue status changes, assignments, and timestamps to describe how work actually moves. It counts
            comments and logged work without storing their text, does not read descriptions, and never changes issues.
          </p>
          <p className="muted">
            {canAdminister
              ? 'Choose a period above, then import history.'
              : 'Only a project administrator can import history. Ask one to open this page.'}
          </p>
          {canAdminister && (
            <div className="empty-sample">
              <h3>No history on this site yet?</h3>
              <p className="muted">
                Jira cannot backdate status changes, so a new site has nothing to measure. Load {SAMPLE_DAYS} days of sample history
                from an invented client services desk to try every feature now. It is labelled as sample everywhere, is never written to Jira,
                and is replaced when you import.
              </p>
              <div className="actions">
                <Button onClick={() => void loadSample()}>Load sample history</Button>
              </div>
            </div>
          )}
        </section>
      )}

      {projectSnapshot?.sample && (
        <SectionMessage appearance="discovery" title="You are looking at sample history">
          <p>
            Every figure here comes from an invented client services desk that Plaudit generated, not from {project?.name ?? 'this project'}'s
            Jira. Import history above to replace it with real history.
          </p>
        </SectionMessage>
      )}

      {groupError && (
        <SectionMessage appearance="error" title="That tag could not be shown">
          <p>{groupError}</p>
          <Button onClick={() => setGroupId(null)}>Show all tasks</Button>
        </SectionMessage>
      )}
      {projectSnapshot && !groupError && (
        <div>
          <Tabs id="plaudit-tabs" selected={tab} onChange={(index) => setTab(index)}>
            <TabList>
              {TABS.map((name) => (
                <Tab key={name}>{name}</Tab>
              ))}
            </TabList>
            <TabPanel>
              <div className="tab-body">
                {!snapshot ? (
                  groupLoading && (
                    <LoadingRegion label={`Loading tasks ${scope}`}>
                      <OverviewSkeleton />
                    </LoadingRegion>
                  )
                ) : (
                <div className="fade-in" key={`${snapshot.importJobId}-${groupId ?? 'all'}`}>
                <OverviewPage
                  snapshot={snapshot}
                  job={job}
                  monitoring={data!.monitoring}
                  scope={selected ? scope : null}
                  readiness={projectSnapshot?.readiness}
                  canAdminister={canAdminister}
                  onTest={testTechnology}
                  onLoadSample={() => void loadSample()}
                />
                </div>
                )}
              </div>
            </TabPanel>
            <TabPanel>
              <div className="tab-body">
                {snapshot ? (
                  <div className="fade-in" key={`${snapshot.importJobId}-${groupId ?? 'all'}`}>
                    <WorkflowPage snapshot={snapshot} filtered={groupId !== null} />
                  </div>
                ) : (
                  groupLoading && <TabLoading label={`Loading tasks ${scope}`} />
                )}
              </div>
            </TabPanel>
            <TabPanel>
              <div className="tab-body">
                {snapshot ? (
                  <div className="fade-in" key={`${snapshot.importJobId}-${groupId ?? 'all'}`}>
                    <LifecyclePage snapshot={snapshot} groupId={groupId} scope={scope} groups={data?.groups ?? null} onPick={setGroupId} />
                  </div>
                ) : (
                  groupLoading && <TabLoading label={`Loading tasks ${scope}`} />
                )}
              </div>
            </TabPanel>
            <TabPanel>
              <div className="tab-body">
                {/* Simulations always cover the whole project, so they need not wait for a tag. */}
                <SimulatePage
                  projectId={projectSnapshot.projectId}
                  importJobId={projectSnapshot.importJobId}
                  canAdminister={canAdminister}
                  filtered={groupId !== null}
                  startRequests={startRequests}
                  onLoadSample={() => void loadSample()}
                />
              </div>
            </TabPanel>
          </Tabs>
        </div>
      )}

      </div>

      {picking === null && data && canAdminister && (projectSnapshot || job) && (
        <footer className="app-footer">
          <Button appearance="subtle" isDisabled={running} onClick={() => setDeleting('open')}>Delete Plaudit data for this project</Button>
        </footer>
      )}
      <DeleteDataDialog
        open={deleting !== 'closed'}
        busy={deleting === 'busy'}
        projectName={project?.name ?? 'this project'}
        onCancel={() => setDeleting('closed')}
        onConfirm={async () => {
          setDeleting('busy');
          await attempt(async () => {
            await api.deleteData(project!.id);
            setGroupId(null);
            await refresh();
          });
          setDeleting('closed');
        }}
      />
    </main>
  );
}

/** Two cards in the shape of the Workflow and Lifecycles tabs, while a tag's results load. */
function TabLoading({ label }: { label: string }) {
  return (
    <LoadingRegion label={label}>
      <div className="stack">
        <CardSkeleton rows={5} titleWidth="30%" />
        <CardSkeleton rows={4} titleWidth="40%" />
      </div>
    </LoadingRegion>
  );
}
