import type { ActivitySummary, NamedCount } from '../../../../shared/schemas/api';
import { sameSplit } from '../utils/insights';
import { formatCount, formatDuration, formatPercent } from '../utils/format';
import { Card } from './Card';
import { DataTable } from './DataTable';
import { StatTile } from './StatTile';

/**
 * Logged work, conversations, endings, links, and service targets for issues
 * created in the period, split into cards that sit with related figures on the Overview.
 */

const share = (a: ActivitySummary, n: number) => (a.cases > 0 ? formatPercent(n / a.cases) : 'Unknown');

export const ACTIVITY_MISSING = 'Import again to see logged work, comments, links, and service targets.';

/** Hands-on work people logged, by the status the issue was in. */
export function LoggedWorkCard({ activity: a }: { activity: ActivitySummary }) {
  const perCase = a.work.hoursPerCase;
  return (
    <Card
      title="Where logged work happens"
      subtitle={
        a.available.work
          ? `${formatCount(Math.round(a.work.hours))} hours logged on ${share(a, a.work.casesWithWork)} of work items${perCase ? `, a median of ${formatDuration(perCase.median * 3600)} each` : ''}.`
          : 'Hands-on work people logged in Jira, by status.'
      }
    >
      {a.work.byState.length > 0 ? (
        <DataTable
          label="Where logged work happens"
          rows={a.work.byState}
          rowKey={(s) => s.state.name}
          stack="medium"
          pageSize={12}
          columns={[
            { key: 'status', label: 'Status', heading: true, cell: (s) => s.state.name },
            { key: 'hours', label: 'Hours logged', numeric: true, cell: (s) => formatCount(Math.round(s.hours)) },
            { key: 'minutes', label: 'Minutes per visit', numeric: true, cell: (s) => (s.minutesPerVisit === null ? 'Unknown' : formatCount(Math.round(s.minutesPerVisit))) },
          ]}
        />
      ) : (
        <p className="muted">No work was logged in Jira, so hands-on time in simulations is assumed.</p>
      )}
    </Card>
  );
}

/** How quickly someone answers, and how much back and forth there is. */
export function ConversationCard({ activity: a }: { activity: ActivitySummary }) {
  const c = a.conversation;
  // A service target for first response measures the same thing, beside this card.
  const targeted = a.serviceTargets.some((t) => /first response/i.test(t.name));
  return (
    <Card title="Responses and replies" subtitle={`${formatCount(a.cases)} work items created in the period. Comment text is never stored.`}>
      <div className="mini-tiles">
        {!targeted && (
          <StatTile
            label="Time to first response"
            value={c.firstResponseSeconds ? formatDuration(c.firstResponseSeconds.median) : 'Unknown'}
            note={c.firstResponseSeconds ? 'Median, first comment by an agent' : 'No responses found'}
          />
        )}
        <StatTile label="Comments per work item" value={c.messagesPerCase ? String(c.messagesPerCase.median) : 'None'} note={c.messagesPerCase ? `Median, ${formatCount(c.messages)} in total` : 'No comments found'} />
        <StatTile
          label="Requester replied"
          value={a.available.conversation ? share(a, c.casesWithRequesterReply) : 'Unknown'}
          note="Share where the requester commented"
        />
      </div>
      {a.truncatedCases > 0 && <p className="muted">{formatCount(a.truncatedCases)} work items had more worklogs or comments than Plaudit read, so these counts are minimums.</p>}
    </Card>
  );
}

export function ServiceTargetsCard({ activity: a }: { activity: ActivitySummary }) {
  return (
    <Card title="Service targets" subtitle="From Jira Service Management.">
      {a.serviceTargets.length > 0 ? (
        <DataTable
          label="Service targets"
          rows={a.serviceTargets}
          rowKey={(t) => t.name}
          stack="medium"
          pageSize={10}
          columns={[
            { key: 'name', label: 'Target', heading: true, cell: (t) => t.name },
            { key: 'met', label: 'Met', numeric: true, cell: (t) => (t.met === null ? 'None completed' : formatPercent(t.met)) },
            { key: 'goal', label: 'Goal', numeric: true, cell: (t) => (t.goalSeconds === null ? 'Unknown' : formatDuration(t.goalSeconds)) },
            { key: 'elapsed', label: 'Median taken', numeric: true, cell: (t) => (t.elapsedSeconds ? formatDuration(t.elapsedSeconds.median) : 'Unknown') },
            { key: 'done', label: 'Completed, running', numeric: true, cell: (t) => `${formatCount(t.completed)}, ${formatCount(t.running)}` },
          ]}
        />
      ) : (
        <p className="muted">No service targets. They appear for service projects with SLAs.</p>
      )}
    </Card>
  );
}

/** Counts by work type, ending, link, request type, and component. */
export function BreakdownCards({ activity: a, caseTypes }: { activity: ActivitySummary | undefined; caseTypes: NamedCount[] }) {
  // A breakdown that splits the work exactly as work types do repeats them, so it is named rather than listed.
  const requestTypes = a && a.requestTypes.length > 0 && !sameSplit(a.requestTypes, caseTypes) ? a.requestTypes : null;
  const components = a && a.components.length > 0 && !sameSplit(a.components, caseTypes) ? a.components : null;
  const repeats = [a && a.requestTypes.length > 0 && !requestTypes && 'request types', a && a.components.length > 0 && !components && 'components'].filter(Boolean);
  return (
    <div className="grid-2">
      <Counts
        title="Work types"
        subtitle={repeats.length > 0 ? `${capitalize(repeats.join(' and '))} match work types, so they are not listed separately.` : undefined}
        rows={caseTypes}
        empty="No work types recorded."
        column="Work type"
      />
      {a && <Counts title="Resolutions" rows={a.resolutions} empty="No resolutions recorded." column="Resolution" />}
      {a && (
        <Counts
          title="Links"
          subtitle={`${share(a, a.casesWithLinks)} of work items link to another.`}
          rows={a.links}
          empty="No links between work items."
          column="Link"
        />
      )}
      {requestTypes && <Counts title="Request types" rows={requestTypes} empty="" column="Request type" />}
      {components && <Counts title="Components" rows={components} empty="" column="Component" />}
    </div>
  );
}

function Counts({ title, subtitle, rows, empty, column }: { title: string; subtitle?: string; rows: NamedCount[]; empty: string; column: string }) {
  return (
    <Card title={title} subtitle={subtitle}>
      {rows.length > 0 ? (
        <DataTable
          label={title}
          rows={rows}
          rowKey={(r) => r.name}
          stack="never"
          pageSize={12}
          columns={[
            { key: 'name', label: column, heading: true, cell: (r) => r.name },
            { key: 'count', label: 'Work items', numeric: true, cell: (r) => formatCount(r.count) },
          ]}
        />
      ) : (
        <p className="muted">{empty}</p>
      )}
    </Card>
  );
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
