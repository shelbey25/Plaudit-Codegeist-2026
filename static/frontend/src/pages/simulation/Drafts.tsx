import Button from '@atlaskit/button/new';
import type { SimulationSetup, TechnologyDraft } from '../../../../../shared/schemas/simulation';
import { Card } from '../../components/Card';
import { DataTable } from '../../components/DataTable';
import { formatDateTime } from '../../utils/format';

/** Technology profiles the Rovo agent drafted. None runs until a person opens it, checks it, and runs it. */
export function DraftsCard({ drafts, setup, onEdit }: { drafts: TechnologyDraft[]; setup: SimulationSetup; onEdit: (draft: TechnologyDraft) => void }) {
  const activity = (id: string | null) => setup.states.find((s) => s.id === id)?.name ?? 'Unknown activity';
  return (
    <Card title="Drafts from Plaudit Analyst" subtitle="Drafted in Rovo. Edit one to check its AI estimates, then run or delete it.">
      <div className="drafts-table">
        <DataTable
          label="Drafts from Plaudit Analyst"
          rows={drafts}
          rowKey={(d) => d.id}
          stack="wide"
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
            { key: 'created', label: 'Drafted', nowrap: true, cell: (d) => formatDateTime(d.createdAt) },
            {
              key: 'edit',
              label: 'Actions',
              hideLabel: true,
              cell: (d) => (
                <Button onClick={() => onEdit(d)} aria-label={`Edit draft ${d.technology.name}`}>
                  Edit
                </Button>
              ),
            },
          ]}
        />
      </div>
    </Card>
  );
}
