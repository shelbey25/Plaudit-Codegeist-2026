import { useState } from 'react';
import type { GroupIndex, GroupKind, GroupSummary } from '../../../../shared/schemas/api';
import { formatCount } from '../utils/format';
import { PickerList, PickerOption, PickerPage, PickerSearch } from './Picker';

const SECTIONS: readonly [GroupKind, string][] = [
  ['tag', 'Tags (Jira labels)'],
  ['type', 'Work types'],
  ['request_type', 'Request types'],
  ['component', 'Components'],
];
/** Past this many choices, a search box helps. */
const SEARCH_FROM = 8;

const tasks = (n: number) => `${formatCount(n)} ${n === 1 ? 'task' : 'tasks'}`;
export const taskScopeLabel = (selected: GroupSummary | null): string => (selected ? `${selected.name} (${formatCount(selected.cases)})` : 'All tasks');

/** Chooses which tasks every tab shows: all of them, or those with one tag, work type, request type, or component. */
export function TaskPage({ index, selected, onChoose, onBack }: { index: GroupIndex; selected: GroupSummary | null; onChoose: (groupId: string | null) => void; onBack: () => void }) {
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const matches = (group: GroupSummary) => group.name.toLowerCase().includes(wanted);
  const shown = SECTIONS.map(([kind, label]) => ({ kind, label, groups: index.groups.filter((g) => g.kind === kind && matches(g)) })).filter((s) => s.groups.length > 0);
  const tagged = index.groups.some((group) => group.kind === 'tag');

  return (
    <PickerPage title="Show tasks with" description="Every tab then shows only these tasks. Simulations always cover the whole project." onBack={onBack}>
      {index.groups.length > SEARCH_FROM && <PickerSearch label="Find a tag, work type, request type, or component" value={query} onChange={setQuery} />}
      {!wanted && (
        <PickerList>
          <PickerOption name="All tasks" detail="Every task in this import" current={selected === null} onSelect={() => onChoose(null)} />
        </PickerList>
      )}
      {shown.map((section) => (
        <PickerList key={section.kind} label={section.label}>
          {section.groups.map((group) => (
            <PickerOption key={group.id} name={group.name} detail={tasks(group.cases)} current={selected?.id === group.id} onSelect={() => onChoose(group.id)} />
          ))}
        </PickerList>
      ))}
      {wanted && shown.length === 0 && <p className="muted">Nothing matches "{query.trim()}".</p>}
      {!tagged && <p className="muted">No task in this import has a Jira label.</p>}
      {index.omitted > 0 && <p className="muted">{formatCount(index.omitted)} less common ones are not listed.</p>}
    </PickerPage>
  );
}
