import Button from '@atlaskit/button/new';
import Select from '@atlaskit/select';
import Textfield from '@atlaskit/textfield';
import type { ModelStateView, SideEffect } from '../../../../../shared/schemas/simulation';
import { Card } from '../../components/Card';
import { NumberField } from '../../components/NumberField';
import { SourceTag } from '../../components/SourceTag';

export const MAX_EFFECTS = 8;
const KIND_NAME = { slower_work: 'Slower work', new_step: 'New step', training: 'Training' } as const;
const APPLIES = [
  { value: 'handled', label: 'Cases the technology handled' },
  { value: 'failed', label: 'Cases where it failed' },
  { value: 'all', label: 'Every case' },
] as const;
const EVERY = { value: '', label: 'Every activity' };

/** New time the technology brings with it. Edited in place; every result includes it. */
export function SideEffectsCard({ effects, activities, people, aiIndexes, onChange, summary }: {
  effects: SideEffect[];
  activities: ModelStateView[];
  people: number;
  /** Positions of costs whose figures are still the AI's. */
  aiIndexes: ReadonlySet<number>;
  onChange: (effects: SideEffect[]) => void;
  /** Collapsible, with this line while closed. */
  summary?: string;
}) {
  const options = activities.map((s) => ({ value: s.id, label: s.name }));
  const update = (i: number, patch: Partial<SideEffect>) => onChange(effects.map((e, j) => (j === i ? ({ ...e, ...patch } as SideEffect) : e)));
  const first = activities[0]?.id ?? '';
  const add = (effect: SideEffect) => onChange([...effects, effect]);
  const full = effects.length >= MAX_EFFECTS;

  return (
    <Card
      summary={summary}
      title="New time it adds"
      subtitle="Technologies often bring new work: a harder tool to learn, checking or fixing its output, complaints, or training. Add what you expect. Plaudit Analyst can propose these by walking through your workflow."
    >
      {effects.length === 0 && <p className="muted">None added. Results then assume the technology adds no new work beyond checking its output and recovering from failures.</p>}
      <ol className="effects">
        {effects.map((effect, i) => (
          <li key={i} className="effect">
            <div className="effect-head">
              <span className="effect-kind">{KIND_NAME[effect.kind]}</span>
              {aiIndexes.has(i) && <SourceTag source="ai_estimate" />}
              <Button onClick={() => onChange(effects.filter((_, j) => j !== i))} aria-label={`Remove ${effect.label}`}>
                Remove
              </Button>
            </div>
            {effect.reason && <p className="muted effect-reason">{effect.reason}</p>}
            <div className="form-grid">
              <div className="field">
                <div className="field-head">
                  <label htmlFor={`effect-${i}-label`}>Label</label>
                </div>
                <Textfield id={`effect-${i}-label`} value={effect.label} maxLength={80} onChange={(e) => update(i, { label: (e.target as HTMLInputElement).value })} />
              </div>
              {effect.kind === 'slower_work' && (
                <>
                  <div className="field">
                    <div className="field-head">
                      <label htmlFor={`effect-${i}-where`}>Where work slows</label>
                    </div>
                    <Select
                      inputId={`effect-${i}-where`}
                      options={[EVERY, ...options]}
                      value={[EVERY, ...options].find((o) => o.value === (effect.stateId ?? '')) ?? EVERY}
                      onChange={(v) => v && update(i, { stateId: v.value || null })}
                    />
                  </div>
                  <NumberField label="Extra hands-on time at first" value={effect.extraShare} onChange={(v) => update(i, { extraShare: v })} percent max={5} />
                  <NumberField label="Extra once learned" value={effect.lastingShare} onChange={(v) => update(i, { lastingShare: v })} percent max={5} />
                  <NumberField label="Days to learn" value={effect.learningDays} onChange={(v) => update(i, { learningDays: Math.round(v) })} max={365} hint="From the first measured day. 0 uses the figure once learned throughout." />
                </>
              )}
              {effect.kind === 'new_step' && (
                <>
                  <div className="field">
                    <div className="field-head">
                      <label htmlFor={`effect-${i}-after`}>After</label>
                    </div>
                    <Select inputId={`effect-${i}-after`} options={options} value={options.find((o) => o.value === effect.afterStateId) ?? null} onChange={(v) => v && update(i, { afterStateId: v.value })} placeholder="Choose an activity" />
                  </div>
                  <div className="field">
                    <div className="field-head">
                      <label htmlFor={`effect-${i}-for`}>For</label>
                    </div>
                    <Select inputId={`effect-${i}-for`} options={[...APPLIES]} value={APPLIES.find((o) => o.value === effect.appliesTo)} onChange={(v) => v && update(i, { appliesTo: v.value })} isSearchable={false} />
                  </div>
                  <NumberField label="Cases that need it" value={effect.chance} onChange={(v) => update(i, { chance: v })} percent max={1} />
                  <NumberField label="Hands-on time" value={effect.workMinutes} onChange={(v) => update(i, { workMinutes: v })} suffix="min" />
                  <NumberField label="Wait before someone takes it" value={effect.waitHours} onChange={(v) => update(i, { waitHours: v })} suffix="hours" step={0.5} hint="On average" />
                </>
              )}
              {effect.kind === 'training' && (
                <>
                  <NumberField label="People to train" value={effect.trainees ?? people} onChange={(v) => update(i, { trainees: Math.round(v) })} min={1} max={10000} hint={effect.trainees == null ? 'Defaults to concurrent staffing. Check how many people across shifts need training.' : 'Count each trainee once, across all shifts.'} />
                  <NumberField label="Hours per person" value={effect.hoursPerPerson} onChange={(v) => update(i, { hoursPerPerson: v })} suffix="hours" hint={`${Math.round(effect.hoursPerPerson * (effect.trainees ?? people))} hours for ${effect.trainees ?? people} people, paid once in the first year`} />
                </>
              )}
            </div>
          </li>
        ))}
      </ol>
      <div className="actions">
        <Button isDisabled={full} onClick={() => add({ kind: 'slower_work', label: 'Learning the new tool', stateId: null, extraShare: 0.3, lastingShare: 0.05, learningDays: 30 })}>
          Add slower work
        </Button>
        <Button isDisabled={full || !first} onClick={() => add({ kind: 'new_step', label: 'Handling complaints', afterStateId: first, appliesTo: 'failed', chance: 0.2, workMinutes: 15, waitHours: 4 })}>
          Add a new step
        </Button>
        <Button isDisabled={full} onClick={() => add({ kind: 'training', label: 'Training', hoursPerPerson: 4 })}>
          Add training
        </Button>
        {full && <span className="muted">At most {MAX_EFFECTS}.</span>}
      </div>
    </Card>
  );
}
