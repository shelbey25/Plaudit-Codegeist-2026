import { useEffect, useState } from 'react';
import type { ObservationSnapshot, RecentTransition } from '../../../../shared/schemas/api';
import { Card } from '../components/Card';
import { SimpleTable } from '../components/ChartCard';
import { DataTable } from '../components/DataTable';
import { IssueKey } from '../components/IssueKey';
import { LoadingRegion, TableSkeleton, useDelayed } from '../components/Loading';
import { StatusTag } from '../components/StatusTag';
import { api, ApiRequestError } from '../services/api';
import { formatCount, formatDateTime, formatDuration, formatPercent } from '../utils/format';

export function WorkflowPage({ snapshot, filtered }: { snapshot: ObservationSnapshot; filtered: boolean }) {
  return (
    <div className="stack">
      <Card title="Observed transitions" subtitle="Every status change recorded in the period, most frequent first. Elapsed time is calendar time in the origin status before the change.">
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
            { key: 'cases', label: 'Issues', numeric: true, cell: (t) => formatCount(t.cases), sort: (t) => t.cases },
            { key: 'median', label: 'Median elapsed', numeric: true, cell: (t) => (t.elapsedSeconds ? formatDuration(t.elapsedSeconds.median) : 'Unknown'), sort: (t) => t.elapsedSeconds?.median ?? -1 },
            { key: 'p90', label: 'P90 elapsed', numeric: true, cell: (t) => (t.elapsedSeconds ? formatDuration(t.elapsedSeconds.p90) : 'Unknown'), sort: (t) => t.elapsedSeconds?.p90 ?? -1 },
          ]}
        />
      </Card>

      <div className="grid-2">
        <Card title="Statuses" subtitle="A return is an issue re-entering a status it had already been in.">
          <SimpleTable
            label="Statuses"
            columns={['Status', 'Issues', 'Visits', 'Here at period end', 'Returns']}
            rows={snapshot.states.map((s) => [s.state.name, s.caseVolume, s.visits, s.ongoingVisits, s.reentries])}
          />
        </Card>
        <Card title="Issue types and priorities">
          <SimpleTable label="Issue types" columns={['Issue type', 'Issues']} rows={snapshot.caseTypes.map((c) => [c.name, c.count])} />
          <div className="gap" />
          <SimpleTable label="Priorities" columns={['Priority', 'Issues']} rows={snapshot.priorities.map((c) => [c.name, c.count])} />
        </Card>
      </div>

      {/* This list covers the whole project, so it would contradict a filtered page. */}
      {!filtered && <RecentTransitions projectId={snapshot.projectId} jobId={snapshot.importJobId} sample={snapshot.sample} />}
    </div>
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
    <Card title="Latest transitions" subtitle="The most recent imported status changes on issues you have permission to see.">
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
            { key: 'by', label: 'Changed by', cell: (row) => ({ human: 'Person', automation: 'Automation', customer: 'Customer' })[row.actorType] ?? 'Unknown' },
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
