import type { ActivitySummary, NamedCount } from '../../../../shared/schemas/api';
import { formatCount, formatDuration, formatPercent } from '../utils/format';
import { Card } from './Card';
import { DataTable } from './DataTable';
import { StatTile } from './StatTile';

/** Logged work, conversations, endings, links, and service targets for issues created in the period. */
export function ActivityPanel({ activity }: { activity: ActivitySummary | undefined }) {
  if (!activity) {
    return (
      <Card title="Work and conversations">
        <p className="muted">Import again to see logged work, comments, links, and service targets. This import was made before Plaudit read them.</p>
      </Card>
    );
  }
  const a = activity;
  const share = (n: number) => (a.cases > 0 ? formatPercent(n / a.cases) : 'Unknown');
  const c = a.conversation;
  return (
    <section className="stack" aria-label="Work and conversations">
      <Card
        title="Work and conversations"
        subtitle={`For the ${formatCount(a.cases)} issues created in the period. Plaudit counts comments and logged work. It never stores their text or who wrote them.`}
      >
        <div className="mini-tiles">
          <StatTile label="Issues with logged work" value={a.available.work ? share(a.work.casesWithWork) : 'None'} note={a.available.work ? `${formatCount(Math.round(a.work.hours))} hours logged` : 'Nobody logged work in Jira'} />
          <StatTile
            label="Logged per finished issue"
            value={a.work.hoursPerCase ? formatDuration(a.work.hoursPerCase.median * 3600) : 'Unknown'}
            note={a.work.hoursPerCase ? `Median of ${formatCount(a.work.hoursPerCase.n)} issues that logged work` : 'No finished issue logged work'}
          />
          <StatTile
            label="Time to first response"
            value={c.firstResponseSeconds ? formatDuration(c.firstResponseSeconds.median) : 'Unknown'}
            note={c.firstResponseSeconds ? `Median. First comment by someone other than the requester or an automation` : 'No responses found'}
          />
          <StatTile label="Comments per issue" value={c.messagesPerCase ? String(c.messagesPerCase.median) : 'None'} note={c.messagesPerCase ? `Median. ${formatCount(c.messages)} comments in total` : 'No comments found'} />
          <StatTile
            label="Requester replied"
            value={a.available.conversation ? share(c.casesWithRequesterReply) : 'Unknown'}
            note={c.hiddenFromRequester === null ? 'Of issues created in the period' : `${formatCount(c.hiddenFromRequester)} internal comments`}
          />
        </div>
        {a.truncatedCases > 0 && (
          <p className="muted">{formatCount(a.truncatedCases)} issues had more worklogs or comments than Plaudit read, so these counts are lower bounds.</p>
        )}
      </Card>

      <div className="grid-2">
        <Card title="Where logged work happens" subtitle="Work is counted in the status the issue was in when it started. Minutes per visit cover only issues whose team logs work.">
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
                { key: 'visits', label: 'Visits with work', numeric: true, cell: (s) => `${formatCount(s.visitsWithWork)} of ${formatCount(s.visits)}` },
              ]}
            />
          ) : (
            <p className="muted">No work was logged in Jira, so hands-on time in simulations is assumed.</p>
          )}
        </Card>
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
      </div>

      <div className="grid-2">
        <Counts title="How issues ended" subtitle="Resolution set when each issue was finished." rows={a.resolutions} empty="No resolutions recorded." column="Resolution" />
        <Counts
          title="Linked issues"
          subtitle={`${formatCount(a.casesWithLinks)} issues (${share(a.casesWithLinks)}) link to another. Duplicates and blockers add work and waiting.`}
          rows={a.links}
          empty="No links between issues."
          column="Link"
        />
      </div>
      {(a.requestTypes.length > 0 || a.components.length > 0) && (
        <div className="grid-2">
          {a.requestTypes.length > 0 && <Counts title="Request types" subtitle="What requesters asked for. Pick one above to see only those issues." rows={a.requestTypes} empty="" column="Request type" />}
          {a.components.length > 0 && <Counts title="Components" subtitle="Pick one above to see only those issues." rows={a.components} empty="" column="Component" />}
        </div>
      )}
    </section>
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
