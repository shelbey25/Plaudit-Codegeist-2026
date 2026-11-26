import Button from '@atlaskit/button/new';
import SectionMessage from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import Tabs, { Tab, TabList, TabPanel } from '@atlaskit/tabs';
import { useState } from 'react';
import { AskAnalyst } from './components/AskAnalyst';
import { DeleteDataDialog } from './components/DeleteDataDialog';
import { ImportControls } from './components/ImportControls';
import { ImportStatus } from './components/ImportStatus';
import { ProjectPicker } from './components/ProjectPicker';
import { TagFilter } from './components/TagFilter';
import { useGroup } from './hooks/useGroup';
import { isRunning, useOverview } from './hooks/useOverview';
import { LifecyclePage } from './pages/LifecyclePage';
import { SimulatePage } from './pages/SimulatePage';
import { OverviewPage } from './pages/OverviewPage';
import { WorkflowPage } from './pages/WorkflowPage';
import { api, ApiRequestError } from './services/api';

/** How the scope reads after "tasks". */
const SCOPE = { tag: 'tagged', type: 'of type', component: 'in component', request_type: 'of request type' } as const;

export function App() {
  const [projectId, setProjectId] = useState<string>();
  const { data, error, loading, refresh, setImportJob } = useOverview(projectId);
  const [actionError, setActionError] = useState<string | null>(null);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<'closed' | 'open' | 'busy'>('closed');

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

  return (
    <main className="app">
      {__PLAUDIT_PREVIEW__ && (
        <div className="preview-banner" role="note">
          Local preview. This is synthetic data and is not connected to Jira.
        </div>
      )}
      <header className="app-header">
        <div>
          <h1>Plaudit</h1>
          <p className="muted">Observed workflow history, before any technology is modeled.</p>
        </div>
        <div className="header-controls">
          <ProjectPicker
            project={project}
            onChange={(id) => {
              setGroupId(null);
              setProjectId(id);
            }}
          />
          <ImportControls
            canImport={canAdminister}
            busy={running || !project}
            hasData={projectSnapshot !== null}
            onImport={(range) => attempt(async () => setImportJob(await api.startImport({ projectId: project!.id, ...range })))}
          />
          {projectSnapshot && <AskAnalyst projectKey={projectSnapshot.projectKey} tag={selected?.name ?? null} onError={setActionError} />}
        </div>
      </header>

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

      {loading && !data && !error && <div className="centered"><Spinner size="large" label="Loading" /></div>}

      {data && !projectSnapshot && !running && (
        <section className="empty">
          <h2>No history imported for {project!.name}</h2>
          <p>
            Plaudit reads issue status changes, assignments, and timestamps to describe how work actually moves. It does not read
            descriptions or comments, and it never changes issues.
          </p>
          <p className="muted">
            {canAdminister
              ? 'Choose a period above, then import history.'
              : 'Only a project administrator can import history. Ask one to open this page.'}
          </p>
        </section>
      )}

      {projectSnapshot && <TagFilter index={data?.groups ?? null} selected={selected} onChange={setGroupId} />}
      {groupError && (
        <SectionMessage appearance="error" title="That tag could not be shown">
          <p>{groupError}</p>
          <Button onClick={() => setGroupId(null)}>Show all tasks</Button>
        </SectionMessage>
      )}
      {groupId && !detail && !groupError && <div className="centered"><Spinner size="large" label="Loading" /></div>}

      {snapshot && (
        <div className={loading ? 'refreshing' : undefined}>
          <Tabs id="plaudit-tabs">
            <TabList>
              <Tab>Overview</Tab>
              <Tab>Workflow</Tab>
              <Tab>Lifecycles</Tab>
              <Tab>Simulate</Tab>
            </TabList>
            <TabPanel><div className="tab-body"><OverviewPage snapshot={snapshot} job={job} monitoring={data!.monitoring} scope={selected ? scope : null} /></div></TabPanel>
            <TabPanel><div className="tab-body"><WorkflowPage snapshot={snapshot} filtered={groupId !== null} /></div></TabPanel>
            <TabPanel>
              <div className="tab-body">
                <LifecyclePage snapshot={snapshot} groupId={groupId} scope={scope} />
              </div>
            </TabPanel>
            <TabPanel>
              <div className="tab-body">
                <SimulatePage projectId={snapshot.projectId} importJobId={snapshot.importJobId} canAdminister={canAdminister} filtered={groupId !== null} />
              </div>
            </TabPanel>
          </Tabs>
        </div>
      )}

      {data && canAdminister && (projectSnapshot || job) && (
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
