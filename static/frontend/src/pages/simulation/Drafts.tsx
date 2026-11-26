import Button from '@atlaskit/button/new';
import type { SimulationSetup, TechnologyDraft } from '../../../../../shared/schemas/simulation';
import { Card } from '../../components/Card';
import { DataTable } from '../../components/DataTable';
import { formatDateTime } from '../../utils/format';

/** Technology profiles the Rovo agent drafted. None runs until a person reviews it. */
export function DraftsCard({ drafts, setup, onReview, onDelete }: { drafts: TechnologyDraft[]; setup: SimulationSetup; onReview: (draft: TechnologyDraft) => void; onDelete: (draft: TechnologyDraft) => void }) {
  const activity = (id: string | null) => setup.states.find((s) => s.id === id)?.name ?? 'Unknown activity';
  return (
    <Card title="Drafts from Plaudit Analyst" subtitle="Drafted by the AI agent from a description. Check each AI estimate before running. A draft moves to Simulations once it runs.">
      <DataTable
        label="Drafts from Plaudit Analyst"
        rows={drafts}
        rowKey={(d) => d.id}
        stack="medium"
        pageSize={10}
        columns={[
          {
            key: 'name',
            label: 'Technology',
            heading: true,
            cell: (d) => (
              <span className="draft-name">
                <strong>{d.technology.name}</strong>
                {d.description && <span className="muted">{d.description}</span>}
              </span>
            ),
          },
          { key: 'activity', label: 'Acts on', cell: (d) => activity(d.technology.targetStateId) },
          { key: 'estimates', label: 'AI estimates', numeric: true, cell: (d) => String(d.aiFields.length) },
          { key: 'effects', label: 'New time costs', numeric: true, cell: (d) => String((d.technology.sideEffects ?? []).length) },
          { key: 'created', label: 'Drafted', nowrap: true, cell: (d) => formatDateTime(d.createdAt) },
          {
            key: 'actions',
            label: 'Actions',
            cell: (d) => (
              <span className="row-actions">
                <Button spacing="compact" onClick={() => onReview(d)}>
                  Review and run
                </Button>
                <Button spacing="compact" appearance="subtle" onClick={() => onDelete(d)} aria-label={`Delete draft ${d.technology.name}`}>
                  Delete
                </Button>
              </span>
            ),
          },
        ]}
      />
    </Card>
  );
}
