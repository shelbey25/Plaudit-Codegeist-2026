import Button from '@atlaskit/button/new';
import Select from '@atlaskit/select';
import type { GroupIndex, GroupSummary } from '../../../../shared/schemas/api';
import { formatCount } from '../utils/format';

interface Option {
  label: string;
  value: string | null;
}
const toOption = (group: GroupSummary): Option => ({ label: `${group.name} (${formatCount(group.cases)})`, value: group.id });
const ALL: Option = { label: 'All tasks', value: null };

export function TagFilter({ index, selected, onChange }: { index: GroupIndex | null; selected: GroupSummary | null; onChange: (groupId: string | null) => void }) {
  if (!index) {
    return <p className="muted">Import again to look at tasks by tag. This import was made before tags were supported.</p>;
  }
  const tags = index.groups.filter((group) => group.kind === 'tag');
  const types = index.groups.filter((group) => group.kind === 'type');
  const components = index.groups.filter((group) => group.kind === 'component');
  const requestTypes = index.groups.filter((group) => group.kind === 'request_type');
  return (
    <div className="tag-filter">
      <label htmlFor="tag-filter">Show tasks with</label>
      <div className="tag-select">
        <Select<Option>
          inputId="tag-filter"
          options={[
            { label: '', options: [ALL] },
            ...(tags.length > 0 ? [{ label: 'Tags (Jira labels)', options: tags.map(toOption) }] : []),
            ...(types.length > 0 ? [{ label: 'Work types', options: types.map(toOption) }] : []),
            ...(requestTypes.length > 0 ? [{ label: 'Request types', options: requestTypes.map(toOption) }] : []),
            ...(components.length > 0 ? [{ label: 'Components', options: components.map(toOption) }] : []),
          ]}
          value={selected ? toOption(selected) : ALL}
          onChange={(option) => onChange(option?.value ?? null)}
          styles={{
            singleValue: (base) => ({ ...base, whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip', overflowWrap: 'anywhere' }),
            option: (base) => ({ ...base, whiteSpace: 'normal', overflowWrap: 'anywhere' }),
          }}
        />
      </div>
      {selected && <Button appearance="subtle" spacing="compact" onClick={() => onChange(null)}>Show all tasks</Button>}
      {tags.length === 0 && <span className="muted">No task in this import has a Jira label.</span>}
      {index.omitted > 0 && <span className="muted">{formatCount(index.omitted)} less common ones are not listed.</span>}
    </div>
  );
}
