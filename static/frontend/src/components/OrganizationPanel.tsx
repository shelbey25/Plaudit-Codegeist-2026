import Button from '@atlaskit/button/new';
import SectionMessage from '@atlaskit/section-message';
import { useOrganizationContext } from '../services/organization';
import { formatCount, formatDateTime } from '../utils/format';
import { Card } from './Card';
import { LoadingRegion, SkeletonLine, useElapsed } from './Loading';
import { DataTable } from './DataTable';

/** Teams, goals, and engineering work around the project, from Teamwork Graph, set beside the baseline. */
export function OrganizationPanel({ projectId }: { projectId: string }) {
  const { response, loading, error, load } = useOrganizationContext(projectId);
  const c = response?.context;
  return (
    <Card
      title="Linked teams, goals, and engineering work"
      subtitle="Read from Atlassian's Teamwork Graph as you, so it shows only what you can see. Plaudit counts people and never stores who they are."
      action={
        <Button appearance={response ? 'subtle' : 'default'} spacing="compact" isLoading={loading} onClick={() => void load()}>
          {response ? 'Refresh' : 'Load from Atlassian'}
        </Button>
      }
    >
      {error && (
        <SectionMessage appearance="warning" title="Teamwork Graph could not be read">
          <p>{error}</p>
        </SectionMessage>
      )}
      {!response && !error && !loading && <p className="muted">Load it to compare the team on record with the people seen in history, and to see which goals this work serves.</p>}
      {!response && loading && <GraphLoading />}
      {response && c && (
        <div className="stack">
          <ul className="reasons">
            {response.insights.map((insight) => (
              <li key={insight}>{insight}</li>
            ))}
          </ul>
          {c.reachable && (
            <div className="grid-2">
              <div>
                <h3 className="section-title">Linked teams</h3>
                {c.teams.length > 0 ? (
                  <DataTable
                    label="Linked teams"
                    rows={c.teams}
                    rowKey={(t) => t.name}
                    stack="never"
                    pageSize={10}
                    columns={[
                      { key: 'name', label: 'Team', heading: true, cell: (t) => t.name },
                      { key: 'members', label: 'Members', numeric: true, cell: (t) => (t.members === null ? 'Unknown' : `${formatCount(t.members)}${t.membersComplete ? '' : ' or more'}`) },
                    ]}
                  />
                ) : (
                  <p className="muted">None linked.</p>
                )}
              </div>
              <div>
                <h3 className="section-title">Goals recent work contributes to</h3>
                {c.goals.length > 0 ? (
                  <DataTable
                    label="Goals recent work contributes to"
                    rows={c.goals}
                    rowKey={(g) => g.name}
                    stack="never"
                    pageSize={10}
                    columns={[
                      { key: 'name', label: 'Goal', heading: true, cell: (g) => g.name },
                      { key: 'due', label: 'Due', nowrap: true, cell: (g) => g.due ?? 'No date' },
                      { key: 'items', label: 'Work items', numeric: true, cell: (g) => `${formatCount(g.workItems)} of ${formatCount(c.sampledWorkItems)}` },
                    ]}
                  />
                ) : (
                  <p className="muted">{c.sampledWorkItems > 0 ? `None of the ${c.sampledWorkItems} most recent work items is linked to a goal.` : 'No work items were checked.'}</p>
                )}
              </div>
            </div>
          )}
          {c.notes.length > 0 && (
            <ul className="limitations">
              {c.notes.map((note) => (
                <li key={note} className="muted">
                  {note}
                </li>
              ))}
            </ul>
          )}
          <p className="muted list-hint">Read {formatDateTime(c.fetchedAt)}.</p>
        </div>
      )}
    </Card>
  );
}

/** Teamwork Graph can take a while: say what is being read, and how long it may take. */
function GraphLoading() {
  const seconds = useElapsed(true);
  return (
    <LoadingRegion label="Reading teams and goals from Atlassian">
      <div className="sk-rows">
        <SkeletonLine width="72%" />
        <SkeletonLine width="58%" />
        <SkeletonLine width="64%" />
      </div>
      <p className="muted list-hint">{seconds < 4 ? 'Reading the teams linked to this project…' : 'Checking which goals and engineering work recent items link to. This can take up to 15 seconds.'}</p>
    </LoadingRegion>
  );
}
