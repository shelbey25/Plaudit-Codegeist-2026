import Button from '@atlaskit/button/new';
import Select from '@atlaskit/select';
import type { GroupIndex, GroupSummary } from '../../../../shared/schemas/api';
import { formatCount } from '../utils/format';
import { repeatsWorkTypes } from '../utils/insights';
import { OptionLabel, wrapStyles } from './SelectOption';

interface Option {
  label: string;
  value: string | null;
  name: string;
  detail: string;
}
const toOption = (group: GroupSummary): Option => ({
  label: `${group.name} (${formatCount(group.cases)})`,
  value: group.id,
  name: group.name,
  detail: `${formatCount(group.cases)} ${group.cases === 1 ? 'task' : 'tasks'}`,
});
const ALL: Option = { label: 'All tasks', value: null, name: 'All tasks', detail: 'Every task in this import' };

/** Which tasks every tab shows: all of them, or those with one tag, work type, request type, or component. */
export function TagFilter({ index, selected, onChange }: { index: GroupIndex | null; selected: GroupSummary | null; onChange: (groupId: string | null) => void }) {
  if (!index) {
    return <p className="muted scope-note">Import again to look at tasks by tag. This import was made before tags were supported.</p>;
  }
  const of = (kind: GroupSummary['kind']) => index.groups.filter((group) => group.kind === kind).map(toOption);
  const sections = [
    { label: 'Tags (Jira labels)', options: of('tag') },
    { label: 'Work types', options: of('type') },
    { label: 'Request types', options: repeatsWorkTypes(index, 'request_type') ? [] : of('request_type') },
    { label: 'Components', options: repeatsWorkTypes(index, 'component') ? [] : of('component') },
  ].filter((section) => section.options.length > 0);
  const tagged = index.groups.some((group) => group.kind === 'tag');
  return (
    <>
      <div className="scope-field scope-tasks">
        <label className="scope-label" htmlFor="tag-filter">
          Show tasks with
        </label>
        <Select<Option>
          inputId="tag-filter"
          options={[{ label: '', options: [ALL] }, ...sections]}
          value={selected ? toOption(selected) : ALL}
          onChange={(option) => onChange(option?.value ?? null)}
          formatOptionLabel={(option, { context }) => (context === 'menu' ? <OptionLabel name={option.name} detail={option.detail} /> : option.label)}
          styles={wrapStyles<Option>()}
        />
      </div>
      {selected && (
        <Button appearance="subtle" onClick={() => onChange(null)}>
          Show all tasks
        </Button>
      )}
      {!tagged && <span className="muted scope-note">No task in this import has a Jira label.</span>}
      {index.omitted > 0 && <span className="muted scope-note">{formatCount(index.omitted)} less common ones are not listed.</span>}
    </>
  );
}
