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

export const ACTIVITY_MISSING = 'Import again to see logged work, comments, links, and service targets. This import was made before Plaudit read them.';

/** Hands-on work people logged, by the status the issue was in. */
export function LoggedWorkCard({ activity: a }: { activity: ActivitySummary }) {
  const perCase = a.work.hoursPerCase;
  return (
    <Card
      title="Where logged work happens"
      subtitle={
        a.available.work
          ? `${share(a, a.work.casesWithWork)} of issues created in the period log work, ${formatCount(Math.round(a.work.hours))} hours in all${perCase ? `, a median of ${formatDuration(perCase.median * 3600)} per finished issue that logged any` : ''}. Work counts in the status the issue was in when it started.`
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
    <Card title="Responses and replies" subtitle={`For the ${formatCount(a.cases)} issues created in the period. Plaudit counts comments. It never stores their text or who wrote them.`}>
      <div className="mini-tiles">
        {!targeted && (
          <StatTile
            label="Time to first response"
            value={c.firstResponseSeconds ? formatDuration(c.firstResponseSeconds.median) : 'Unknown'}
            note={c.firstResponseSeconds ? 'Median. First comment by someone other than the requester or an automation' : 'No responses found'}
          />
        )}
        <StatTile label="Comments per issue" value={c.messagesPerCase ? String(c.messagesPerCase.median) : 'None'} note={c.messagesPerCase ? `Median. ${formatCount(c.messages)} comments in total` : 'No comments found'} />
        <StatTile
          label="Requester replied"
          value={a.available.conversation ? share(a, c.casesWithRequesterReply) : 'Unknown'}
          note="Of issues created in the period, the share where the requester added a comment"
        />
      </div>
      {a.truncatedCases > 0 && <p className="muted">{formatCount(a.truncatedCases)} issues had more worklogs or comments than Plaudit read, so these counts are lower bounds.</p>}
    </Card>
  );
}

export function ServiceTargetsCard({ activity: a }: { activity: ActivitySummary }) {
  return (
    <Card title="Service targets" subtitle="As tracked by Jira Service Management. Met is the share of completed cycles inside the goal.">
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
        <p className="muted">No service targets found. They appear for Jira Service Management projects with SLAs.</p>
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
        subtitle={`Issues of each type in the period. Pick one above to see only those issues.${repeats.length > 0 ? ` ${capitalize(repeats.join(' and '))} split the work the same way, so they are not listed separately.` : ''}`}
        rows={caseTypes}
        empty="No work types recorded."
        column="Work type"
      />
      {a && <Counts title="How issues ended" subtitle="Resolution set when each issue was finished." rows={a.resolutions} empty="No resolutions recorded." column="Resolution" />}
      {a && (
        <Counts
          title="Linked issues"
          subtitle={`${formatCount(a.casesWithLinks)} issues (${share(a, a.casesWithLinks)}) link to another. Duplicates and blockers add work and waiting.`}
          rows={a.links}
          empty="No links between issues."
          column="Link"
        />
      )}
      {requestTypes && <Counts title="Request types" subtitle="What requesters asked for. Pick one above to see only those issues." rows={requestTypes} empty="" column="Request type" />}
      {components && <Counts title="Components" subtitle="Pick one above to see only those issues." rows={components} empty="" column="Component" />}
    </div>
  );
}

function Counts({ title, subtitle, rows, empty, column }: { title: string; subtitle: string; rows: NamedCount[]; empty: string; column: string }) {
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
            { key: 'count', label: 'Issues', numeric: true, cell: (r) => formatCount(r.count) },
          ]}
        />
      ) : (
        <p className="muted">{empty}</p>
      )}
    </Card>
  );
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
