import SectionMessage from '@atlaskit/section-message';
import type { OrganizationContext } from '../../../../shared/schemas/api';
import { useOrganizationContext } from '../services/organization';
import { formatCount, formatDateTime } from '../utils/format';
import { DataTable } from './DataTable';
import { LoadingRegion, SkeletonLine, useElapsed } from './Loading';

type Team = OrganizationContext['teams'][number];

/** The other projects a team works in, in a few words. */
const otherProjects = (team: Team) =>
  team.otherProjects === undefined || team.otherProjects === null
    ? 'Unknown'
    : team.otherProjects.length === 0
      ? 'Only this project'
      : `${team.otherProjects.map((p) => p.name).join(', ')}${team.moreProjects ? ', and more' : ''}`;

/**
 * Teams, goals, and engineering work around the project, from Teamwork Graph, set beside the baseline.
 * Read as the person viewing when it first appears, since what they may see decides what it shows.
 */
export function OrganizationPanel({ projectId, importJobId }: { projectId: string; importJobId?: string }) {
  const { response, loading, error, load } = useOrganizationContext(projectId, true, importJobId);
  const c = response?.context;
  const projectsRead = c?.teams.some((t) => t.otherProjects !== undefined) ?? false;
  return (
    <div className="stack">
      {error && (
        <SectionMessage appearance="warning" title="Teamwork Graph could not be read">
          <p>{error}</p>
        </SectionMessage>
      )}
      {!response && loading && <GraphLoading />}
      {response && c && (
        <>
          {/* What stands out first, then what could not be read, as one list. */}
          {response.insights.length + c.notes.length > 0 && (
            <div className="notes">
              <h3 className="notes-title">Notes on linked work</h3>
              <ul className="reasons">
                {[...response.insights, ...c.notes].map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          {c.reachable && (
            <div className="grid-2">
              <div>
                <h3 className="section-title">Linked teams</h3>
                {c.teams.length > 0 ? (
                  <DataTable
                    label="Linked teams"
                    rows={c.teams}
                    rowKey={(t) => t.name}
                    stack="medium"
                    pageSize={10}
                    columns={[
                      { key: 'name', label: 'Team', heading: true, cell: (t) => t.name },
                      { key: 'members', label: 'Members', numeric: true, cell: (t) => (t.members === null ? 'Unknown' : `${formatCount(t.members)}${t.membersComplete ? '' : ' or more'}`) },
                      ...(projectsRead ? [{ key: 'projects', label: 'Also works in', cell: otherProjects }] : []),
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
        </>
      )}
      {(response || error) && (
        <p className="muted list-hint">
          {c && `Read ${formatDateTime(c.fetchedAt)}. `}
          <button type="button" className="link-button" disabled={loading} onClick={() => void load()}>
            {loading ? 'Reading…' : error && !response ? 'Try again' : 'Refresh'}
          </button>
        </p>
      )}
    </div>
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
