import { useEffect, useState } from 'react';
import type { ObservationSnapshot, RecentTransition } from '../../../../shared/schemas/api';
import { Card } from '../components/Card';
import { Disclosure } from '../components/Section';
import { SimpleTable } from '../components/ChartCard';
import { DataTable } from '../components/DataTable';
import { IssueKey } from '../components/IssueKey';
import { LoadingRegion, TableSkeleton, useDelayed } from '../components/Loading';
import { StatusTag } from '../components/StatusTag';
import { api, ApiRequestError } from '../services/api';
import { formatCount, formatDateTime, formatDuration, formatPercent } from '../utils/format';

/**
 * How work moves between statuses, at the foot of the Lifecycles tab. Each part
 * is closed until asked for: the answers are above it, and this is the evidence.
 */
export function WorkflowSections({ snapshot, filtered }: { snapshot: ObservationSnapshot; filtered: boolean }) {
  return (
    <>
      <Disclosure title="Moves between statuses" description="Every status change in the period, and how many issues passed through each status.">
        <Card title="Observed transitions" subtitle="Most frequent first. Time is calendar time in the first status before the change.">
          <DataTable
            label="Observed transitions"
            rows={snapshot.transitions}
            rowKey={(t) => `${t.from.id}-${t.to.id}`}
            stack="wide"
            initialSort={{ key: 'count', descending: true }}
            pageSize={15}
            empty={<p className="muted">No status changes were recorded in this period.</p>}
            columns={[
              { key: 'from', label: 'From', primary: true, cell: (t) => <StatusTag {...t.from} />, sort: (t) => t.from.name },
              { key: 'to', label: 'To', primary: true, cell: (t) => <StatusTag {...t.to} />, sort: (t) => t.to.name },
              { key: 'count', label: 'Transitions', numeric: true, cell: (t) => formatCount(t.count), sort: (t) => t.count },
              { key: 'share', label: 'Share of exits', numeric: true, cell: (t) => formatPercent(t.shareOfOutgoing), sort: (t) => t.shareOfOutgoing },
              { key: 'median', label: 'Median time before', numeric: true, cell: (t) => (t.elapsedSeconds ? formatDuration(t.elapsedSeconds.median) : 'Unknown'), sort: (t) => t.elapsedSeconds?.median ?? -1 },
            ]}
          />
        </Card>
        <Card title="Statuses" subtitle="How many issues passed through each status, and how many were still there when the period ended.">
          <SimpleTable
            label="Statuses"
            columns={['Status', 'Issues', 'Still there at the end']}
            // Finished work stays in a done status, so a count there says nothing.
            rows={snapshot.states.map((s) => [s.state.name, s.caseVolume, s.state.category === 'done' ? 'Finished' : s.ongoingVisits])}
          />
        </Card>
      </Disclosure>

      <PriorityTimes snapshot={snapshot} />

      {/* This list covers the whole project, so it would contradict a filtered page. */}
      {!filtered && (
        <Disclosure title="Latest changes" description="The most recent status changes on issues you have permission to see.">
          <RecentTransitions projectId={snapshot.projectId} jobId={snapshot.importJobId} sample={snapshot.sample} />
        </Disclosure>
      )}
    </>
  );
}

/** Does priority change how long work takes? Counts alone cannot say. */
function PriorityTimes({ snapshot }: { snapshot: ObservationSnapshot }) {
  const rows = (snapshot.priorityTimes ?? []).filter((p) => p.finished >= 5 && p.cycleTimeSeconds);
  if (!snapshot.priorityTimes) {
    return (
      <Disclosure title="Time to finish by priority" description="Import again to see whether priority changes how long work takes.">
        <p className="muted">This import was made before time by priority was measured.</p>
      </Disclosure>
    );
  }
  if (rows.length < 2) return null;
  const fastest = rows.reduce((a, b) => (b.cycleTimeSeconds!.median < a.cycleTimeSeconds!.median ? b : a));
  const slowest = rows.reduce((a, b) => (b.cycleTimeSeconds!.median > a.cycleTimeSeconds!.median ? b : a));
  const ratio = slowest.cycleTimeSeconds!.median / Math.max(fastest.cycleTimeSeconds!.median, 1);
  const answer =
    ratio < 1.2
      ? `Priority makes little difference: every priority finishes in a median of about ${formatDuration(fastest.cycleTimeSeconds!.median)}.`
      : `${fastest.name} finishes fastest, in a median of ${formatDuration(fastest.cycleTimeSeconds!.median)}; ${slowest.name} takes ${formatDuration(slowest.cycleTimeSeconds!.median)}.`;
  return (
    <Disclosure title="Time to finish by priority" description={answer}>
      <Card title="Time to finish by priority" subtitle="From creation to done, for issues finished in the period. Priorities with fewer than 5 finished issues are left out.">
        <DataTable
          label="Time to finish by priority"
          rows={rows}
          rowKey={(p) => p.name}
          stack="medium"
          pageSize={10}
          columns={[
            { key: 'priority', label: 'Priority', heading: true, cell: (p) => p.name },
            { key: 'finished', label: 'Finished', numeric: true, cell: (p) => formatCount(p.finished) },
            { key: 'median', label: 'Median time to finish', numeric: true, cell: (p) => formatDuration(p.cycleTimeSeconds!.median) },
            { key: 'p90', label: '1 in 10 take over', numeric: true, cell: (p) => formatDuration(p.cycleTimeSeconds!.p90) },
          ]}
        />
      </Card>
    </Disclosure>
  );
}

function RecentTransitions({ projectId, jobId, sample }: { projectId: string; jobId: string; sample?: boolean }) {
  const [rows, setRows] = useState<RecentTransition[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stopped = false;
    setRows(null);
    setError(null);
    api.recentTransitions(projectId).then(
      (next) => !stopped && setRows(next),
      (cause: ApiRequestError) => !stopped && setError(cause.message),
    );
    return () => {
      stopped = true;
    };
  }, [projectId, jobId]);

  return (
    <Card title="Latest transitions" subtitle="The most recent imported status changes, newest first.">
      {error && <p className="muted">{error}</p>}
      {rows === null && error === null && <TransitionsLoading />}
      {rows !== null && (
        <DataTable
          label="Latest transitions"
          rows={rows}
          rowKey={(row) => row.eventId}
          stack="wide"
          pageSize={10}
          empty={<p className="muted">No transitions are visible to you.</p>}
          columns={[
            {
              key: 'issue',
              label: 'Issue',
              primary: true,
              nowrap: true,
              cell: (row) => <IssueKey caseKey={row.caseKey} sample={sample} />,
            },
            { key: 'from', label: 'From', primary: true, cell: (row) => (row.from ? <StatusTag {...row.from} /> : 'Unknown') },
            { key: 'to', label: 'To', primary: true, cell: (row) => (row.to ? <StatusTag {...row.to} /> : 'Unknown') },
            { key: 'when', label: 'When', nowrap: true, cell: (row) => formatDateTime(row.timestamp) },
            // Only worth a column when changes come from more than one kind of actor.
            ...(new Set(rows.map((row) => row.actorType)).size > 1
              ? [{ key: 'by', label: 'Changed by', cell: (row: RecentTransition) => ({ human: 'Person', automation: 'Automation', customer: 'Customer' })[row.actorType] ?? 'Unknown' }]
              : []),
          ]}
        />
      )}
    </Card>
  );
}

function TransitionsLoading() {
  const show = useDelayed(true);
  if (!show) return null;
  return (
    <LoadingRegion label="Loading the latest transitions">
      <TableSkeleton rows={5} columns={5} />
    </LoadingRegion>
  );
}
