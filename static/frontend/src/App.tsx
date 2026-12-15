import Button from '@atlaskit/button/new';
import SectionMessage from '@atlaskit/section-message';
import Tabs, { Tab, TabList, TabPanel } from '@atlaskit/tabs';
import { lazy, Suspense, useMemo, useState } from 'react';
import { ChartVisibility } from './components/ChartCard';
import { AskAnalyst } from './components/AskAnalyst';
import { MoreActions } from './components/MoreActions';
import { DeleteDataDialog } from './components/DeleteDataDialog';
import { FullPageContext } from './components/FullPage';
import { CardSkeleton, LoadingRegion, OverviewSkeleton, SkeletonLine, useDelayed, UpdatingNote } from './components/Loading';
import { DEFAULT_PERIOD, ImportButton, importRange, PeriodSelect, periodProblem, type Period } from './components/ImportControls';
import { ImportStatus } from './components/ImportStatus';
import { ProjectPicker } from './components/ProjectPicker';
import { TagFilter } from './components/TagFilter';
import { useGroup } from './hooks/useGroup';
import { isRunning, useOverview } from './hooks/useOverview';
import { LifecyclePage } from './pages/LifecyclePage';
import { OrganizationPage } from './pages/OrganizationPage';
import { OverviewPage } from './pages/OverviewPage';
import { api, ApiRequestError } from './services/api';

const SimulatePage = lazy(async () => ({ default: (await import('./pages/SimulatePage')).SimulatePage }));

// Four tabs: how work moves now, what slows it down, who does it and how it connects, and what a technology would change.
const TABS = ['Overview', 'Lifecycles', 'Organization', 'Simulate'] as const;
/** Matches the backend's sample period. */
const SAMPLE_DAYS = 90;

/** How the scope reads after "work items". */
const SCOPE = { tag: 'tagged', type: 'of type', component: 'in component', request_type: 'of request type' } as const;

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
  // A part opened as the whole page draws here, and everything else is hidden meanwhile.
  const [fullPageTarget, setFullPageTarget] = useState<HTMLDivElement | null>(null);
  const [fullPage, setFullPage] = useState(false);
  const fullPageSlot = useMemo(() => (fullPageTarget ? { target: fullPageTarget, show: setFullPage } : null), [fullPageTarget]);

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
  const scope = selected ? `${SCOPE[selected.kind]} "${selected.name}"` : 'all work items';
  // The first load shows the page's shape at once, as the static page did before the script ran; later waits get
  // placeholders only when long enough to notice, and figures already shown stay readable while they refresh.
  const firstLoad = loading && !data && !error;
  const updating = useDelayed(loading && data !== null, 400);
  const groupLoading = useDelayed(groupId !== null && !detail && !groupError, 150);
  const loadSample = () => attempt(async () => setImportJob(await api.loadSampleHistory(project!.id)));
  const startImport = () => attempt(async () => setImportJob(await api.startImport({ projectId: project!.id, ...importRange(period) })));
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
      <div ref={setFullPageTarget} className="full-page-slot" />
      <FullPageContext.Provider value={fullPageSlot}>
      {/* Hidden, not removed, while a part fills the page, so Back returns to exactly what was there. */}
      <div className="app-main" hidden={fullPage}>
      <header className="app-header">
        <div className="app-title">
          <h1>Plaudit</h1>
          <p className="muted">Test a technology on your real workflow before you buy it.</p>
        </div>
        <div className="header-actions">
          {projectSnapshot && <AskAnalyst projectKey={projectSnapshot.projectKey} tag={selected?.name ?? null} onError={setActionError} />}
          <ImportButton
            canImport={canAdminister}
            busy={running || !project}
            ready={periodProblem(period) === null}
            hasData={projectSnapshot !== null}
            onImport={() => void startImport()}
          />
          {/* A destructive action stays out of the way, as in Atlassian's own products; its dialog is where it turns red. */}
          {data && canAdminister && (projectSnapshot || job) && (
            <MoreActions actions={[{ label: 'Delete Plaudit data', disabled: running, onSelect: () => setDeleting('open') }]} />
          )}
        </div>
      </header>

      <div className="scope-bar" role="group" aria-label="What Plaudit shows">
        <ProjectPicker
          project={project}
          onChange={(id) => {
            setGroupId(null);
            setProjectId(id);
          }}
        />
        {canAdminister && <PeriodSelect period={period} disabled={running} onChange={setPeriod} />}
        {projectSnapshot && <TagFilter index={data?.groups ?? null} selected={selected} onChange={setGroupId} />}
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
            Plaudit reads status changes and timestamps to measure how work moves. It never stores comment text or
            descriptions, and never changes Jira.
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
                Load {SAMPLE_DAYS} days from an invented client services desk. Compare an AI receptionist with a drafting assistant on the Simulate tab.
                Sample history stays in Plaudit until you import your own.
              </p>
              <div className="actions">
                <Button onClick={() => void loadSample()}>Load sample history</Button>
              </div>
            </div>
          )}
        </section>
      )}

      {projectSnapshot?.sample && (
        <SectionMessage appearance="discovery">
          <div className="sample-note">
            <div className="sample-note-text">
              <h2 className="sample-note-title">Sample history</h2>
              <p>Figures come from an invented client services desk, not {project?.name ?? 'this project'}. Import history to use your own.</p>
            </div>
            {canAdminister && (
              <Button isDisabled={running || periodProblem(period) !== null} onClick={() => void startImport()}>
                Import history
              </Button>
            )}
          </div>
        </SectionMessage>
      )}

      {groupError && (
        <SectionMessage appearance="error" title="That tag could not be shown">
          <p>{groupError}</p>
          <Button onClick={() => setGroupId(null)}>Show all work items</Button>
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
                    <LoadingRegion label={`Loading work items ${scope}`}>
                      <OverviewSkeleton />
                    </LoadingRegion>
                  )
                ) : (
                  <div className="fade-in" key={`${snapshot.importJobId}-${groupId ?? 'all'}`}>
                    <ChartVisibility.Provider value={tab === 0 && !fullPage}>
                      <OverviewPage
                        snapshot={snapshot}
                        job={job}
                        scope={selected ? scope : null}
                        readiness={projectSnapshot?.readiness}
                        canAdminister={canAdminister}
                        groups={data?.groups ?? null}
                        onTest={testTechnology}
                        onLoadSample={() => void loadSample()}
                      />
                    </ChartVisibility.Provider>
                  </div>
                )}
              </div>
            </TabPanel>
            <TabPanel>
              <div className="tab-body">
                {snapshot ? (
                  <div className="fade-in" key={`${snapshot.importJobId}-${groupId ?? 'all'}`}>
                    <LifecyclePage snapshot={snapshot} groupId={groupId} scope={scope} groups={data?.groups ?? null} />
                  </div>
                ) : (
                  groupLoading && <TabLoading label={`Loading work items ${scope}`} />
                )}
              </div>
            </TabPanel>
            <TabPanel>
              <div className="tab-body">
                {/* Teams and roles belong to the whole project, so the tab need not wait for a tag. */}
                <OrganizationPage snapshot={projectSnapshot} filtered={groupId !== null} />
              </div>
            </TabPanel>
            <TabPanel>
              <div className="tab-body simulate">
                {/* Simulations always cover the whole project, so they need not wait for a tag. */}
                <Suspense fallback={<TabLoading label="Loading simulations" />}>
                  <SimulatePage
                    projectId={projectSnapshot.projectId}
                    key={`${projectSnapshot.projectId}-${projectSnapshot.importJobId}`}
                    importJobId={projectSnapshot.importJobId}
                    canAdminister={canAdminister}
                    filtered={groupId !== null}
                    startRequests={startRequests}
                    onLoadSample={() => void loadSample()}
                  />
                </Suspense>
              </div>
            </TabPanel>
          </Tabs>
        </div>
      )}

      </div>
      </FullPageContext.Provider>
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

/** Two cards in the shape of the Lifecycles tab, while a tag's results load. */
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
