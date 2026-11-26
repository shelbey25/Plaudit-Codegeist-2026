import { roleLabels } from '../../../../../shared/roles';
import type { SimulationConfig, SimulationSetup } from '../../../../../shared/schemas/simulation';
import { NumberField } from '../../components/NumberField';
import { SourceTag } from '../../components/SourceTag';
import { formatCount, formatDuration, formatPercent } from '../../utils/format';

type Operations = SimulationConfig['operations'];

/**
 * The roles found in history, and work that waits on other work. Both change
 * how the simulation runs, so each can be switched off.
 */
export function TeamStructure({ setup, operations: o, onChange }: { setup: SimulationSetup; operations: Operations; onChange: (next: Partial<Operations>) => void }) {
  const found = setup.dependencies;
  if (!found) {
    return <p className="field-hint">Import again to find roles and work that waits on other work. This import was made before Plaudit read them.</p>;
  }
  const roles = found.roles;
  const labels = roleLabels(roles);
  const split = o.roles?.enabled === true;
  const people = o.roles?.people ?? Object.fromEntries(roles.map((r) => [r.id, r.suggested]));
  const total = (next: Record<string, number>) => Math.max(1, Object.values(next).reduce((sum, n) => sum + n, 0));
  const setPeople = (id: string, n: number) => {
    const next = { ...people, [id]: Math.max(0, Math.round(n)) };
    onChange({ roles: { enabled: true, people: next }, peopleAvailable: total(next), peopleFrom: undefined });
  };
  const holds = o.dependencies ?? { blocked: false, children: false };
  const respected = (r: { respected: number | null }) => (r.respected === null ? '' : ` ${formatPercent(r.respected)} of them closed after what they waited on.`);

  return (
    <>
      {roles.length >= 2 && (
        <fieldset className="schedule">
          <legend className="visually-hidden">Roles</legend>
          <label className="schedule-toggle">
            <input
              type="checkbox"
              checked={split}
              onChange={(e) =>
                onChange(e.target.checked ? { roles: { enabled: true, people }, peopleAvailable: total(people), peopleFrom: undefined } : { roles: { enabled: false, people } })
              }
            />{' '}
            Split the team into the roles found in history
          </label>
          <p className="field-hint">
            {split
              ? 'Each group does only its own statuses, so work can queue for one group while another is idle. People who worked across groups can do any of their statuses.'
              : `Off: everyone can do every status. History shows ${roles.length} groups of people who move work out of different statuses.`}
          </p>
          {split && (
            <div className="form-grid">
              {roles.map((role) => (
                <NumberField
                  key={role.id}
                  label={`${labels[role.id]}: ${role.states.join(', ')}`}
                  value={people[role.id] ?? 0}
                  onChange={(v) => setPeople(role.id, v)}
                  min={0}
                  hint={
                    <>
                      <SourceTag source="assumed" />
                      {`${formatCount(role.people)} ${role.people === 1 ? 'person' : 'people'} did this in history, ${formatPercent(role.share)} of the moves. Suggested ${role.suggested}.`}
                    </>
                  }
                />
              ))}
            </div>
          )}
          {split && <p className="muted">{formatCount(total(people))} people in all.</p>}
        </fieldset>
      )}

      {(found.blocked.cases > 0 || found.children.cases > 0) && (
        <fieldset className="schedule">
          <legend className="field-label">Work that waits on other work</legend>
          {found.blocked.cases > 0 && (
            <label className="schedule-toggle">
              <input type="checkbox" checked={holds.blocked} onChange={(e) => onChange({ dependencies: { ...holds, blocked: e.target.checked } })} /> Hold blocked work until what it waits on closes
            </label>
          )}
          {found.blocked.cases > 0 && (
            <p className="field-hint">
              <SourceTag source="measured" />
              {`${formatPercent(found.blocked.share)} of work items were blocked by another${found.blocked.heldHours === null ? '' : `, typically ${formatDuration(found.blocked.heldHours * 3600)} from their creation until it closed`}.${respected(found.blocked)}`}
            </p>
          )}
          {found.children.cases > 0 && (
            <label className="schedule-toggle">
              <input type="checkbox" checked={holds.children} onChange={(e) => onChange({ dependencies: { ...holds, children: e.target.checked } })} /> Hold larger items until their parts close
            </label>
          )}
          {found.children.cases > 0 && (
            <p className="field-hint">
              <SourceTag source="measured" />
              {`${formatPercent(found.children.share)} of work items are part of a larger one.${respected(found.children)}`}
            </p>
          )}
        </fieldset>
      )}
    </>
  );
}
