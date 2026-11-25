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
import { isRunning, useOverview } from './hooks/useOverview';
import { OverviewPage } from './pages/OverviewPage';
import { WorkflowPage } from './pages/WorkflowPage';
import { api, ApiRequestError } from './services/api';

export function App() {
  const [projectId, setProjectId] = useState<string>();
  const { data, error, loading, refresh, setImportJob } = useOverview(projectId);
  const [actionError, setActionError] = useState<string | null>(null);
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
  const snapshot = data?.snapshot ?? null;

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
          <ProjectPicker project={project} onChange={setProjectId} />
          <ImportControls
            canImport={canAdminister}
            busy={running || !project}
            hasData={snapshot !== null}
            onImport={(range) => attempt(async () => setImportJob(await api.startImport({ projectId: project!.id, ...range })))}
          />
          {snapshot && <AskAnalyst projectKey={snapshot.projectKey} onError={setActionError} />}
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

      {data && !snapshot && !running && (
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

      {snapshot && (
        <div className={loading ? 'refreshing' : undefined}>
          <Tabs id="plaudit-tabs">
            <TabList>
              <Tab>Overview</Tab>
              <Tab>Observed workflow</Tab>
            </TabList>
            <TabPanel><div className="tab-body"><OverviewPage snapshot={snapshot} job={job} monitoring={data!.monitoring} /></div></TabPanel>
            <TabPanel><div className="tab-body"><WorkflowPage snapshot={snapshot} /></div></TabPanel>
          </Tabs>
        </div>
      )}

      {data && canAdminister && (snapshot || job) && (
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
            await refresh();
          });
          setDeleting('closed');
        }}
      />
    </main>
  );
}
