import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import Lozenge from '@atlaskit/lozenge';
import { router } from '@forge/bridge';
import { useEffect, useState } from 'react';
import type { ObservationSnapshot, RecentTransition } from '../../../../shared/schemas/api';
import type { StateCategory } from '../../../../shared/schemas/workflow';
import { Card } from '../components/Card';
import { SimpleTable } from '../components/ChartCard';
import { api, ApiRequestError } from '../services/api';
import { formatCount, formatDateTime, formatDuration, formatPercent } from '../utils/format';

const APPEARANCE = { todo: 'default', in_progress: 'inprogress', done: 'success', unknown: 'moved' } as const;

function Status({ name, category }: { name: string; category: StateCategory }) {
  return <Lozenge appearance={APPEARANCE[category]} maxWidth={180}>{name}</Lozenge>;
}

export function WorkflowPage({ snapshot }: { snapshot: ObservationSnapshot }) {
  return (
    <div className="stack">
      <Card title="Observed transitions" subtitle="Every status change recorded in the period, most frequent first. Elapsed time is calendar time in the origin status before the change.">
        <DynamicTable
          caption={undefined}
          head={{
            cells: [
              { key: 'from', content: 'From', isSortable: true },
              { key: 'to', content: 'To', isSortable: true },
              { key: 'count', content: 'Transitions', isSortable: true },
              { key: 'share', content: 'Share of exits', isSortable: true },
              { key: 'cases', content: 'Issues', isSortable: true },
              { key: 'median', content: 'Median elapsed', isSortable: true },
              { key: 'p90', content: 'P90 elapsed', isSortable: true },
            ],
          }}
          rows={snapshot.transitions.map((t) => ({
            key: `${t.from.id}-${t.to.id}`,
            cells: [
              { key: t.from.name, content: <Status {...t.from} /> },
              { key: t.to.name, content: <Status {...t.to} /> },
              { key: t.count, content: formatCount(t.count) },
              { key: t.shareOfOutgoing, content: formatPercent(t.shareOfOutgoing) },
              { key: t.cases, content: formatCount(t.cases) },
              { key: t.elapsedSeconds?.median ?? -1, content: t.elapsedSeconds ? formatDuration(t.elapsedSeconds.median) : 'Unknown' },
              { key: t.elapsedSeconds?.p90 ?? -1, content: t.elapsedSeconds ? formatDuration(t.elapsedSeconds.p90) : 'Unknown' },
            ],
          }))}
          defaultSortKey="count"
          defaultSortOrder="DESC"
          rowsPerPage={15}
          emptyView={<p className="muted">No status changes were recorded in this period.</p>}
        />
      </Card>

      <div className="grid-2">
        <Card title="Statuses" subtitle="A return is an issue re-entering a status it had already been in.">
          <SimpleTable
            columns={['Status', 'Issues', 'Visits', 'Here at period end', 'Returns']}
            rows={snapshot.states.map((s) => [s.state.name, s.caseVolume, s.visits, s.ongoingVisits, s.reentries])}
          />
        </Card>
        <Card title="Issue types and priorities">
          <SimpleTable columns={['Issue type', 'Issues']} rows={snapshot.caseTypes.map((c) => [c.name, c.count])} />
          <div className="gap" />
          <SimpleTable columns={['Priority', 'Issues']} rows={snapshot.priorities.map((c) => [c.name, c.count])} />
        </Card>
      </div>

      <RecentTransitions projectId={snapshot.projectId} jobId={snapshot.importJobId} />
    </div>
  );
}

function RecentTransitions({ projectId, jobId }: { projectId: string; jobId: string }) {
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
      <DynamicTable
        isLoading={rows === null && error === null}
        head={{ cells: ['Issue', 'From', 'To', 'When', 'Changed by'].map((content) => ({ key: content, content })) }}
        rows={(rows ?? []).map((row) => ({
          key: row.eventId,
          cells: [
            {
              key: 'issue',
              content: (
                <Button appearance="subtle" spacing="compact" onClick={() => void router.open(`/browse/${row.caseKey}`)}>
                  {row.caseKey}
                </Button>
              ),
            },
            { key: 'from', content: row.from ? <Status {...row.from} /> : 'Unknown' },
            { key: 'to', content: row.to ? <Status {...row.to} /> : 'Unknown' },
            { key: 'when', content: formatDateTime(row.timestamp) },
            { key: 'by', content: { human: 'Person', automation: 'Automation', customer: 'Customer' }[row.actorType] ?? 'Unknown' },
          ],
        }))}
        emptyView={<p className="muted">No transitions are visible to you.</p>}
      />
    </Card>
  );
}
