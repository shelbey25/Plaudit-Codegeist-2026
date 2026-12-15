import Lozenge from '@atlaskit/lozenge';
import { useEffect, useState } from 'react';
import { roleLabels } from '../../../../shared/roles';
import type { ObservationSnapshot, WorkStructure } from '../../../../shared/schemas/api';
import { Card } from '../components/Card';
import { DataTable } from '../components/DataTable';
import { CardSkeleton, LoadingRegion, SkeletonLine } from '../components/Loading';
import { OrganizationPanel } from '../components/OrganizationPanel';
import { Section } from '../components/Section';
import { StatTile } from '../components/StatTile';
import { api, type ApiRequestError } from '../services/api';
import { formatCount, formatDate, formatDateTime, formatHours, formatPercent } from '../utils/format';

/** "A, B, and C". */
const list = (names: readonly string[]) => (names.length <= 1 ? (names[0] ?? '') : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`);

type Finding = { key: string; label: string; text: string; tone: 'neutral' | 'warning' };

/** How the work is organized: a headline, what stands out, and what to do about its weakest point. */
export function organizationSummary(d: WorkStructure): { headline: string; findings: Finding[]; next?: string } | null {
  if (d.people === 0) return null;
  const groups = d.roles.filter((r) => !r.shared);
  const shared = d.roles.find((r) => r.shared);
  const moved = d.statuses.filter((s) => s.moves > 0);
  const alone = moved.filter((s) => s.people === 1).map((s) => s.name);
  const headline = `${formatCount(d.people)} ${d.people === 1 ? 'person' : 'people'} moved this project's work${groups.length >= 2 ? `, in ${groups.length} groups that pass it between them` : ''}.`;
  const findings: Finding[] = [];
  if (shared && shared.share >= 0.05) {
    const all = shared.states.length === d.statuses.length;
    findings.push({
      key: 'shared',
      label: 'Across groups',
      tone: 'neutral',
      text: `${shared.people === 1 ? 'One person works' : `${formatCount(shared.people)} people work`} across ${all ? `all ${shared.states.length}` : shared.states.length} statuses and ${shared.people === 1 ? 'makes' : 'make'} ${formatPercent(shared.share)} of all moves.`,
    });
  }
  if (alone.length > 0) findings.push({ key: 'cover', label: 'Cover', tone: 'warning', text: `Only one person moves work out of ${list(alone)}.` });
  else if (moved.length > 0) findings.push({ key: 'cover', label: 'Cover', tone: 'neutral', text: `At least ${formatCount(Math.min(...moved.map((s) => s.people)))} people move work out of every status.` });
  const next =
    alone.length > 0
      ? `Agree who covers ${list(alone)} when that person is away.`
      : groups.length >= 2
        ? 'When you test a technology, split the team into these groups to see where work queues.'
        : undefined;
  return { headline, findings, next };
}

/**
 * How the organization around this project works: the teams, goals, and engineering work Atlassian links to
 * it, then who does the work and how it connects, from history. Covers the whole project whatever the filter,
 * as teams and roles do not belong to one tag.
 */
export function OrganizationPage({ snapshot, filtered }: { snapshot: ObservationSnapshot; filtered: boolean }) {
  const { projectId, importJobId } = snapshot;
  const [data, setData] = useState<WorkStructure | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stopped = false;
    setData(null);
    setError(null);
    api.workStructure(projectId).then(
      (next) => !stopped && setData(next),
      (cause: ApiRequestError) => !stopped && setError(cause.message),
    );
    return () => {
      stopped = true;
    };
  }, [projectId, importJobId]);
  const summary = data && organizationSummary(data);

  return (
    <div className="stack sections org-page">
      {(summary || (!data && !error)) && (
        <section className="card summary" aria-labelledby="org-summary-title">
          <div className="summary-head">
            <h2 id="org-summary-title" className="summary-kicker">Summary</h2>
            <p className="summary-meta muted">
              {formatDate(snapshot.window.from)} to {formatDate(snapshot.window.to)} · {formatCount(snapshot.totals.cases)} work items · Synced {formatDateTime(snapshot.generatedAt)}
            </p>
          </div>
          {filtered && <p className="summary-scope muted">Covers every work item in the project, whatever the filter.</p>}
          {summary ? (
            <>
              <p className="summary-headline">{summary.headline}</p>
              {summary.findings.length > 0 && (
                <dl className="findings">
                  {summary.findings.map((f) => (
                    <div key={f.key} className={`finding finding-${f.tone}`}>
                      <dt>{f.label}</dt>
                      <dd>{f.text}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {summary.next && (
                <div className="summary-foot">
                  <p className="takeaway-next">
                    <span className="takeaway-label">Next step</span>
                    <span>{summary.next}</span>
                  </p>
                </div>
              )}
            </>
          ) : (
            <span role="status" aria-label="Loading the summary" className="summary-headline">
              <SkeletonLine size="heading" width="min(36em, 100%)" />
            </span>
          )}
        </section>
      )}

      <Section title="Linked teams, goals, and engineering work" description="From Atlassian's Teamwork Graph, as you can see it. People are counted, never stored.">
        <OrganizationPanel key={importJobId} projectId={projectId} importJobId={importJobId} />
      </Section>

      {error && <p className="muted">{error}</p>}
      {!data && !error && (
        <LoadingRegion label="Loading who does the work">
          <div className="grid-2">
            <CardSkeleton rows={3} titleWidth="30%" />
            <CardSkeleton rows={5} titleWidth="40%" />
          </div>
        </LoadingRegion>
      )}
      {data && (
        <>
          <Section title="Who does the work" description="Groups of people history shows, by the statuses they move work out of. Counted, never named.">
            {data.roles.length > 0 ? (
              <div className="grid-2">
                <GroupsCard data={data} />
                <CoverCard data={data} />
              </div>
            ) : (
              <p className="muted">Import again to find who does the work. This import was made before Plaudit read it.</p>
            )}
          </Section>
          <Section title="How work connects" description="Links between work items, larger items made of smaller ones, and changes of assignee.">
            <ConnectionsBody data={data} />
          </Section>
        </>
      )}
    </div>
  );
}

function GroupsCard({ data }: { data: WorkStructure }) {
  const labels = roleLabels(data.roles);
  return (
    <Card title="Groups" subtitle="The same groups the simulation can split the team into.">
      <DataTable
        label="Groups"
        rows={data.roles}
        rowKey={(r) => r.id}
        stack="medium"
        columns={[
          {
            key: 'group',
            label: 'Group',
            heading: true,
            cell: (r) => (
              <span className="org-group">
                <strong>{labels[r.id]}</strong>
                <span className="muted">{r.shared && r.states.length === data.statuses.length ? 'Every status' : r.states.join(', ')}</span>
              </span>
            ),
          },
          { key: 'people', label: 'People', numeric: true, cell: (r) => formatCount(r.people) },
          { key: 'share', label: 'Share of moves', numeric: true, cell: (r) => formatPercent(r.share) },
        ]}
      />
    </Card>
  );
}

function CoverCard({ data }: { data: WorkStructure }) {
  return (
    <Card title="Cover for each status" subtitle="People who moved work out of each open status.">
      <DataTable
        label="Cover for each status"
        rows={data.statuses}
        rowKey={(s) => s.name}
        stack="never"
        columns={[
          { key: 'status', label: 'Status', heading: true, cell: (s) => s.name },
          {
            key: 'people',
            label: 'People',
            numeric: true,
            cell: (s) =>
              s.people === 1 ? (
                <span className="org-alone">
                  <Lozenge appearance="moved">One person</Lozenge> 1
                </span>
              ) : (
                formatCount(s.people)
              ),
          },
          { key: 'moves', label: 'Moves', numeric: true, cell: (s) => formatCount(s.moves) },
        ]}
      />
    </Card>
  );
}

function ConnectionsBody({ data }: { data: WorkStructure }) {
  const { links, blocked, children, reassignments } = data;
  const outside = (blocked?.outside ?? 0) + (children?.outside ?? 0);
  const duplicates = links?.types.filter((t) => /duplicat/i.test(t.name)).reduce((sum, t) => sum + t.count, 0) ?? 0;
  return (
    <div className="grid-2">
      {links && (
        <Card
          title="Link types"
          subtitle={`${formatPercent(links.share)} of work items link to another.${duplicates > 0 ? ` ${formatCount(duplicates)} ${duplicates === 1 ? 'is a duplicate' : 'are duplicates'}: the same request raised twice.` : ''}`}
        >
          {links.types.length > 0 ? (
            <DataTable
              label="Link types"
              rows={links.types}
              rowKey={(r) => r.name}
              stack="never"
              pageSize={12}
              columns={[
                { key: 'name', label: 'Link', heading: true, cell: (r) => r.name },
                { key: 'count', label: 'Work items', numeric: true, cell: (r) => formatCount(r.count) },
              ]}
            />
          ) : (
            <p className="muted">No links between work items.</p>
          )}
        </Card>
      )}
      <div className="stack-tight">
        <div className="tiles tiles-2">
          {links && <StatTile label="Linked to other work" value={formatPercent(links.share)} note={`${formatCount(links.workItems)} work items`} />}
          {children && (
            <StatTile
              label="Part of a larger item"
              value={formatPercent(children.share)}
              note={children.heldHours !== null ? `The larger item waits a median ${formatHours(children.heldHours)} for its last part` : `${formatCount(children.workItems)} work items`}
            />
          )}
          {blocked && (
            <StatTile
              label="Wait on other work"
              value={formatPercent(blocked.share)}
              note={blocked.heldHours !== null ? `What they wait on closes a median ${formatHours(blocked.heldHours)} after they are raised` : `${formatCount(blocked.workItems)} work items`}
            />
          )}
          <StatTile label="Changes of assignee a work item" value={reassignments.perWorkItem.toFixed(1)} note={`${formatCount(reassignments.total)} in all`} />
        </div>
        {outside > 0 && <p className="muted list-hint">{`${formatCount(outside)} ${outside === 1 ? 'work item links' : 'work items link'} to work Plaudit did not import, such as another project's, so ${outside === 1 ? 'it' : 'they'} cannot be followed.`}</p>}
      </div>
    </div>
  );
}
