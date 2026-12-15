import Button from '@atlaskit/button/new';
import Select from '@atlaskit/select';
import Textfield from '@atlaskit/textfield';
import { useId, useMemo, useState } from 'react';
import SectionMessage from '@atlaskit/section-message';
import { aiLabels } from '../../../../../shared/aiLabels';
import { MAX_REPLICATIONS, simulationConfigSchema, type InterventionMode, type Schedule, type SideEffect, type SimulationConfig, type SimulationSetup, type TechnologyConfig, type TechnologyDraft } from '../../../../../shared/schemas/simulation';
import { Card } from '../../components/Card';
import { NumberField, NumberInput } from '../../components/NumberField';
import { PresetField } from '../../components/PresetField';
import { SourceTag } from '../../components/SourceTag';
import { formatCount, formatDuration, formatMoney } from '../../utils/format';
import { criteriaText, simulationName, DAY_NAMES, describeEffect, describeSchedule, neededPeople as peopleNeeded, openMinutesPerWeek, scheduleOf } from './inputs';
import { SideEffectsCard } from './SideEffects';
import { TeamStructure } from './TeamStructure';
import { roleLabels, scaleRoles } from '../../../../../shared/roles';
import { useOrganizationContext } from '../../services/organization';

const CATEGORIES = [
  { value: 'ai_classification', label: 'AI ticket classification' },
  { value: 'ai_support_agent', label: 'AI customer support agent' },
  { value: 'ai_document_processing', label: 'AI document processing' },
  { value: 'ai_recommendation', label: 'AI recommendation assistant' },
  { value: 'automation', label: 'Conventional automation' },
  { value: 'custom', label: 'Other technology' },
] as const;

const MODES: { value: InterventionMode; label: string; help: string }[] = [
  { value: 'automate', label: 'Does the work', help: 'Handles the activity instead of a person. Failures go to a person.' },
  { value: 'assist', label: 'Speeds people up', help: 'A person still does the activity, faster.' },
  { value: 'auto_resolve', label: 'Resolves cases outright', help: 'Closes the case at this point. Failures continue as normal.' },
];

/** True while a field, or "sideEffects.<index>", still holds what the AI agent chose. Same rule as the server. */
export function isAiEstimate(draft: TechnologyDraft | undefined, technology: TechnologyConfig, field: string): boolean {
  return !!draft && aiLabels(draft, technology).includes(field);
}

/** Where a draft's figures came from, as the banner above the form says it. */
export function draftTitle(draft: Pick<TechnologyDraft, 'source'>): string {
  return draft.source === 'rovo' ? 'Drafted by Plaudit Analyst' : draft.source === 'fill' ? 'Filled in by AI from your description' : 'Contains AI estimates';
}

export function SimulationForm({ projectId, setup, initial, existingNames, reviewFirst, draft, filled, onSubmit, onCancel, onDeleteDraft, busy }: {
  projectId: string;
  setup: SimulationSetup;
  initial: SimulationConfig;
  existingNames: string[];
  reviewFirst?: boolean;
  /** Set when the inputs came from a draft by AI: Plaudit Analyst in Rovo, or Fill in with AI. */
  draft?: TechnologyDraft;
  /** Just filled in with AI: what it left out, and the Confluence pages it read. */
  filled?: { notes: string[]; pagesUsed: string[] } | null;
  onSubmit: (name: string, config: SimulationConfig) => void;
  onCancel: () => void;
  /** Set when the form edits a saved draft, which can then be deleted from here. */
  onDeleteDraft?: () => void;
  busy: boolean;
}) {
  const [customName, setName] = useState<string | null>(null);
  const [config, setConfig] = useState(initial);
  const name = customName ?? simulationName(config, existingNames);
  const [reviewing, setReviewing] = useState(!!reviewFirst);
  const organization = useOrganizationContext(projectId, false, setup.importJobId);
  const graph = organization.response?.context;
  const roster = graph?.people ?? null;
  const otherProjects = [...new Set(graph?.teams.flatMap((team) => team.otherProjects?.map((p) => p.key) ?? []) ?? [])];
  const goals = organization.response?.context.goals ?? [];
  const t = config.technology;
  const o = config.operations;
  const set = {
    tech: (patch: Partial<SimulationConfig['technology']>) => setConfig((c) => ({ ...c, technology: { ...c.technology, ...patch } })),
    ops: (patch: Partial<SimulationConfig['operations']>) => setConfig((c) => ({ ...c, operations: { ...c.operations, ...patch } })),
    run: (patch: Partial<SimulationConfig['run']>) => setConfig((c) => ({ ...c, run: { ...c.run, ...patch } })),
    criteria: (patch: Partial<SimulationConfig['criteria']>) => setConfig((c) => ({ ...c, criteria: { ...c.criteria, ...patch } })),
    schedule: (patch: Partial<Schedule>) => setConfig((c) => ({ ...c, operations: { ...c.operations, schedule: { ...scheduleOf(c), ...patch } } })),
  };
  const schedule = scheduleOf(config);
  const labels = draft ? aiLabels(draft, t) : [];
  const ai = (field: keyof TechnologyConfig) => (labels.includes(field) ? <SourceTag source="ai_estimate" /> : null);
  const aiCount = labels.length;
  const effects = t.sideEffects ?? [];
  const aiEffects = new Set(labels.filter((l) => l.startsWith('sideEffects.')).map((l) => Number(l.slice('sideEffects.'.length))));

  const activities = setup.states.filter((s) => s.category !== 'done');
  const targets = activities.map((s) => ({
    value: s.id,
    label: `${s.name}${s.medianSojournSeconds !== null ? `, median ${formatDuration(s.medianSojournSeconds)}` : ''}`,
  }));
  const workPerDay = useMemo(
    () => setup.states.reduce((sum, s) => sum + s.visitsPerDay * (o.workMinutes[s.id] ?? 0), 0) * (1 + o.workloadChange),
    [setup.states, o.workMinutes, o.workloadChange],
  );
  const neededPeople = peopleNeeded(workPerDay, schedule);
  const problems = [
    schedule.enabled && !schedule.workingDays.some(Boolean) && 'Choose at least one working day.',
    // Checked here rather than corrected while typing, so typing 18 into a cleared field is not read as 1 then 18.
    schedule.enabled && (schedule.startHour < 0 || schedule.startHour > 23) && 'Working hours must start between 0 and 23.',
    schedule.enabled && (schedule.endHour < 1 || schedule.endHour > 24) && 'Working hours must end between 1 and 24.',
    schedule.enabled && schedule.endHour <= schedule.startHour && 'Working hours must end after they start.',
    schedule.enabled && (schedule.utcOffsetHours < -12 || schedule.utcOffsetHours > 14) && 'Hours from UTC must be between -12 and 14.',
    (config.run.replications < 10 || config.run.replications > MAX_REPLICATIONS) && `Choose between 10 and ${MAX_REPLICATIONS} runs.`,
    (o.peopleAvailable < 1 || o.peopleAvailable > 1000) && 'Choose between 1 and 1,000 people available.',
    !name.trim() && 'Give the simulation a name.',
    effects.some((e) => e.kind === 'training' && e.trainees != null && (e.trainees < 1 || e.trainees > 10000)) && 'Choose between 1 and 10,000 trainees.',
    o.roles?.enabled && !Object.values(o.roles.people).some((n) => n > 0) && 'Assign at least one person to a role.',
    !activities.some((s) => s.id === t.targetStateId) && 'Choose the activity the technology acts on.',
    !t.name.trim() && 'Name the technology.',
    effects.some((e) => !e.label.trim()) && 'Give every new time cost a label.',
    effects.some((e) => e.kind === 'new_step' && !activities.some((s) => s.id === e.afterStateId)) && 'Choose the activity each new step follows.',
  ].filter((problem): problem is string => !!problem);

  // Native number bounds alone do not block Atlaskit buttons. Use the resolver's schema, including custom run depth.
  const parsed = simulationConfigSchema.safeParse(config);
  if (!parsed.success && problems.length === 0) {
    const issue = parsed.error.issues[0]!;
    const field = String(issue.path.at(-1)).replace(/([A-Z])/g, ' $1').toLowerCase();
    const percent = ['adoptionRate', 'successRate', 'reviewRate', 'waitingReduction', 'humanTimeSaved', 'savingsRealization', 'chance', 'medianReduction', 'targetComplianceGain'].includes(String(issue.path.at(-1)));
    const label = ({ successRate: 'Cases it gets right', adoptionRate: 'Cases it handles', savingsRealization: 'Released time that becomes savings' } as Record<string, string>)[String(issue.path.at(-1))] ?? field;
    problems.push(percent ? `Choose between 0% and 100% for ${label}.` : `Check ${label}. ${issue.message}`);
  }
  if (reviewing) {
    return <Review problems={problems} onCancel={onCancel} name={name} config={config} setup={setup} draft={draft} onBack={() => setReviewing(false)} onRun={() => onSubmit(name.trim(), config)} onRuns={(replications) => set.run({ replications })} busy={busy} />;
  }

  return (
    <div className="stack">
      {draft && (
        <SectionMessage appearance="discovery" title={filled ? draftTitle({ source: 'fill' }) : draftTitle(draft)}>
          {draft.description && <p className="draft-quote">{draft.description}</p>}
          <p>
            {aiCount > 0
              ? `${aiCount} ${aiCount === 1 ? 'figure is an AI estimate' : 'figures are AI estimates'}, tagged below. Check each before running.`
              : 'Every AI estimate has been replaced.'}
            {filled && filled.pagesUsed.length > 0 ? ` It also read: ${filled.pagesUsed.join(', ')}.` : ''}
          </p>
          {filled && filled.notes.length > 0 && (
            <ul className="limitations">
              {filled.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </SectionMessage>
      )}
      <Card title="What you are testing">
        <div className="form-grid">
          <div className="field">
            <div className="field-head">
              <label htmlFor="tech-name">Technology name</label>
            </div>
            <Textfield id="tech-name" value={t.name} maxLength={80} onChange={(e) => set.tech({ name: (e.target as HTMLInputElement).value })} />
          </div>
          <div className="field">
            <div className="field-head">
              <label htmlFor="tech-target">Activity it acts on</label>
              {ai('targetStateId')}
            </div>
            <Select inputId="tech-target" options={targets} value={targets.find((x) => x.value === t.targetStateId) ?? null} onChange={(v) => v && set.tech({ targetStateId: v.value })} placeholder="Choose an activity" />
          </div>
        </div>
        <fieldset className="modes">
          <legend>How it helps {ai('mode')}</legend>
          {MODES.map((mode) => (
            <label key={mode.value} className={`mode${t.mode === mode.value ? ' mode-selected' : ''}`}>
              <input type="radio" name="mode" value={mode.value} checked={t.mode === mode.value} onChange={() => set.tech({ mode: mode.value })} />
              <span>
                <strong>{mode.label}</strong>
                <span className="muted">{mode.help}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="form-grid">
          <NumberField label="Cases it handles" value={t.adoptionRate} onChange={(v) => set.tech({ adoptionRate: v })} percent max={1} tag={ai('adoptionRate')} hint="Of cases reaching the activity" />
          <NumberField label="Cases it gets right" value={t.successRate} onChange={(v) => set.tech({ successRate: v })} percent max={1} tag={ai('successRate')} hint="Of the cases it handles" />
        </div>
      </Card>

      <Card title="What it costs">
        <div className="form-grid">
          <NumberField label="Implementation, one time" value={t.implementationCost} onChange={(v) => set.tech({ implementationCost: v })} suffix="$" step={100} tag={ai('implementationCost')} />
          <NumberField label="Subscription, per month" value={t.monthlyCost} onChange={(v) => set.tech({ monthlyCost: v })} suffix="$" step={10} tag={ai('monthlyCost')} />
          <PresetField
            label="Released time that becomes savings"
            value={o.savingsRealization}
            presets={SAVINGS}
            onChange={(v) => set.ops({ savingsRealization: v })}
            custom={{ label: 'Share of released time that becomes savings', percent: true, max: 1 }}
            hint="Only if it avoids hiring or overtime. Time people spend on other work is not cash."
          />
        </div>
      </Card>

      {o.savingsRealization === 0 && (
        <p className="capacity-note">Capacity only. The financial estimate will count no cash savings. Choose a share only if the team can avoid spending.</p>
      )}
      <h2 className="dash-section-title form-fine-title">Fine-tune <span className="muted">(optional)</span></h2>
      <p className="muted form-fine-hint">Filled in from your history and defaults.</p>

      <Card title="How it performs" summary={performanceSummary(t, labels)}>
        <div className="form-grid">
          <div className="field">
            <div className="field-head">
              <label htmlFor="tech-category">Kind of technology</label>
              {ai('category')}
            </div>
            <Select inputId="tech-category" options={[...CATEGORIES]} value={CATEGORIES.find((c) => c.value === t.category)} onChange={(v) => v && set.tech({ category: v.value })} isSearchable={false} />
          </div>
          <NumberField label="Its processing time" value={t.techMinutes} onChange={(v) => set.tech({ techMinutes: v })} suffix="min" step={0.5} tag={ai('techMinutes')} hint="Per case" />
          {t.mode === 'assist' && <NumberField label="Hands-on time it saves" value={t.humanTimeSaved} onChange={(v) => set.tech({ humanTimeSaved: v })} percent max={1} tag={ai('humanTimeSaved')} />}
          {t.mode !== 'auto_resolve' && (
            <NumberField label="Waiting it removes" value={t.waitingReduction} onChange={(v) => set.tech({ waitingReduction: v })} percent max={1} tag={ai('waitingReduction')} hint="Of the time nobody is working on the case" />
          )}
          <NumberField label="Outputs a person checks" value={t.reviewRate} onChange={(v) => set.tech({ reviewRate: v })} percent max={1} tag={ai('reviewRate')} />
          <NumberField label="Time to check one" value={t.reviewMinutes} onChange={(v) => set.tech({ reviewMinutes: v })} suffix="min" tag={ai('reviewMinutes')} />
          <NumberField label="Extra time when it fails" value={t.recoveryMinutes} onChange={(v) => set.tech({ recoveryMinutes: v })} suffix="min" tag={ai('recoveryMinutes')} hint="On top of doing the work by hand" />
        </div>
      </Card>

      <SideEffectsCard effects={effects} activities={activities} people={o.peopleAvailable} aiIndexes={aiEffects} onChange={(next) => set.tech({ sideEffects: next })} summary={effectsSummary(effects, aiEffects.size)} />

      <Card title="Team and workload" summary={teamSummary(config, setup, workPerDay)} subtitle="Hands-on time is measured only where time is logged in Jira, so check it.">
        <div className="form-grid">
          {o.roles?.enabled ? (
            <div className="field">
              <div className="field-head">
                <span className="field-label">{schedule.enabled ? 'People working during working hours' : 'People available at any moment'}</span>
              </div>
              <p className="field-static">{formatCount(o.peopleAvailable)}, split into roles below</p>
            </div>
          ) : (
          <NumberField
            label={schedule.enabled ? 'People working during working hours' : 'People available at any moment'}
            value={o.peopleAvailable}
            onChange={(v) => set.ops({ peopleAvailable: Math.max(1, Math.round(v)), peopleFrom: undefined })}
            min={1}
            tag={<SourceTag source={o.peopleFrom === 'teams' ? 'atlassian' : setup.sources.peopleAvailable} />}
            hint={Number.isFinite(neededPeople) ? `The workload below needs at least ${neededPeople}${schedule.enabled ? ' in these hours' : ''}.` : 'Choose working hours first.'}
          />
          )}
          <NumberField label="Workload change" value={o.workloadChange} onChange={(v) => set.ops({ workloadChange: v })} percent min={-0.9} max={5} hint={`Observed ${setup.observed.arrivalsPerDay.toFixed(1)} new cases a day`} />
          <NumberField label="Resolution target" value={o.resolutionTargetHours} onChange={(v) => set.ops({ resolutionTargetHours: v })} suffix="hours" min={0.25} hint="For the share resolved in time" />
        </div>
        <div className="staffing-context">
          <strong>Check staffing against Teamwork Graph</strong>
          <p>{setup.observed.distinctActors} people moved work in this history. The simulation assumes {o.peopleAvailable} available at once.</p>
          {setup.sample && <p className="muted">Linked teams belong to the selected Jira project. The sample desk is fictional.</p>}
          {otherProjects.length > 0 && <p>Linked teams also work in {otherProjects.slice(0, 4).join(', ')}{otherProjects.length > 4 ? ' and other projects' : ''}. Check how many people can cover this work at once.</p>}
          {organization.error && <p role="status">Teamwork Graph is unavailable. Enter staffing manually or try again.</p>}
          {roster !== null && roster > 0 && roster <= 1000 ? (
            <>
              {o.peopleFrom === 'teams' && o.peopleAvailable === roster ? (
                <p><SourceTag source="atlassian" /> Using the {roster} members of the linked teams. {o.roles?.enabled ? 'The role split remains an assumption.' : ''}</p>
              ) : (
                <div className="actions">
                  <span>{roster} linked members. Use this total only if they work at the same time.{o.roles?.enabled ? ' Role sizes will scale proportionally.' : ''}</span>
                  <Button onClick={() => set.ops({
                    peopleAvailable: roster, peopleFrom: 'teams',
                    ...(o.roles?.enabled ? { roles: { enabled: true, people: scaleRoles(o.roles.people, roster) } } : {}),
                  })}>Use {roster}</Button>
                </div>
              )}
            </>
          ) : (
            <div className="actions">
              {graph && <span>{roster && roster > 1000 ? 'This roster exceeds the 1,000-person limit.' : 'No usable team size found. Check linked teams and permissions.'}</span>}
              <Button isDisabled={organization.loading} onClick={() => void organization.load()}>
                {organization.loading ? 'Checking Atlassian…' : 'Check the team size in Atlassian'}
              </Button>
            </div>
          )}
        </div>
        <TeamStructure setup={setup} operations={o} onChange={(next) => set.ops(next)} />
        <fieldset className="schedule">
          <legend className="visually-hidden">Working hours</legend>
          <label className="schedule-toggle">
            <input type="checkbox" checked={schedule.enabled} onChange={(e) => set.schedule({ enabled: e.target.checked })} /> People work only during working hours
          </label>
          <p className="field-hint">
            {schedule.enabled
              ? 'Hands-on work waits for the next working hour. Cases still arrive at any time, as observed. Observed times already include nights and weekends, so the baseline may run slower than history: check it against history in the results.'
              : 'Off: people are assumed to be available around the clock, which suits teams with shifts or on-call cover.'}
          </p>
          {schedule.enabled && (
            <div className="schedule-fields">
              <div className="field">
                <div className="field-head">
                  <span className="field-label" id="working-days">Working days</span>
                </div>
                <div className="days" role="group" aria-labelledby="working-days">
                  {DAY_NAMES.map((day, i) => (
                    <label key={day} className={`day${schedule.workingDays[i] ? ' day-on' : ''}`}>
                      <input
                        type="checkbox"
                        checked={schedule.workingDays[i]}
                        onChange={(e) => set.schedule({ workingDays: schedule.workingDays.map((on, j) => (j === i ? e.target.checked : on)) })}
                      />
                      {day}
                    </label>
                  ))}
                </div>
              </div>
              <NumberField label="Start" value={schedule.startHour} onChange={(v) => set.schedule({ startHour: Math.round(v) })} min={0} max={23} suffix=":00" />
              <NumberField label="End" value={schedule.endHour} onChange={(v) => set.schedule({ endHour: Math.round(v) })} min={1} max={24} suffix=":00" />
              <NumberField
                label="Hours from UTC"
                value={schedule.utcOffsetHours}
                onChange={(v) => set.schedule({ utcOffsetHours: Math.round(v * 2) / 2 })}
                min={-12}
                max={14}
                step={0.5}
                hint={`For example, -5 for New York in winter. ${Math.round(openMinutesPerWeek(schedule) / 60)} working hours a week.`}
              />
            </div>
          )}
        </fieldset>
        <h3 className="section-title">
          Hands-on minutes per visit {!activities.some((s) => s.workSource) && <SourceTag source={setup.sources.workMinutes} />}
        </h3>
        <div className="work-grid">
          {activities.map((s) => (
            <NumberField
              key={s.id}
              label={s.name}
              value={o.workMinutes[s.id] ?? 0}
              onChange={(v) => set.ops({ workMinutes: { ...o.workMinutes, [s.id]: Math.max(0, v) } })}
              suffix="min"
              tag={s.workSource && <SourceTag source={o.workMinutes[s.id] === s.defaultWorkMinutes ? s.workSource : 'assumed'} />}
              hint={`${s.visitsPerDay.toFixed(1)} visits a day${s.medianSojournSeconds !== null ? `, median stay ${formatDuration(s.medianSojournSeconds)}` : ''}`}
            />
          ))}
        </div>
        <p className="muted">About {formatCount(Math.round(workPerDay / 60))} hours of hands-on work a day.</p>
      </Card>

      <Card title="More about costs" summary={`${formatMoney(o.hourlyCost)} an hour of work, ${formatMoney(t.costPerCase)} a case handled.`}>
        <div className="form-grid">
          <NumberField label="Cost of an hour of work" value={o.hourlyCost} onChange={(v) => set.ops({ hourlyCost: v })} suffix="$" hint="Including overheads" />
          <NumberField label="Cost per case handled" value={t.costPerCase} onChange={(v) => set.tech({ costPerCase: v })} suffix="$" step={0.01} tag={ai('costPerCase')} />
        </div>
      </Card>

      <Card title="Success, and how it runs" summary={runSummary(config)} subtitle="Success means every chosen criterion is met.">
        {goals.length > 0 && (
          <p className="goals-hint">
            <SourceTag source="atlassian" />
            Recent work in this project contributes to {goals.map((g) => `${g.name}${g.due ? ` (due ${g.due})` : ''}`).join('; ')}. Choose criteria that would show progress on these.
          </p>
        )}
        <div className="form-grid">
          <div className="field">
            <div className="field-head">
              <label htmlFor="sim-name">Simulation name</label>
            </div>
            <Textfield id="sim-name" value={name} maxLength={80} onChange={(e) => setName((e.target as HTMLInputElement).value)} />
          </div>
          <NumberField label="Days simulated" value={config.run.days} onChange={(v) => set.run({ days: Math.round(v) })} min={7} max={180} hint="After a 14-day warm-up" />
          <RunsField config={config} onRuns={(replications) => set.run({ replications })} />
          <NumberField label="Random seed" value={config.run.seed} onChange={(v) => set.run({ seed: Math.max(0, Math.round(v)) })} hint="The same seed gives the same results" />
        </div>
        <div className="criteria">
          <Criterion
            label="Median resolution time falls by at least"
            checked={config.criteria.medianReduction !== null}
            onCheck={(on) => set.criteria({ medianReduction: on ? 0.2 : null })}
            figure={{ label: 'Least fall in median resolution time', value: config.criteria.medianReduction ?? 0.2, onChange: (v) => set.criteria({ medianReduction: v }), percent: true, max: 1 }}
          />
          <Criterion
            label="Cases resolved within target rise by at least"
            checked={config.criteria.targetComplianceGain !== null}
            onCheck={(on) => set.criteria({ targetComplianceGain: on ? 0.1 : null })}
            figure={{ label: 'Least rise in cases resolved within target', value: config.criteria.targetComplianceGain ?? 0.1, onChange: (v) => set.criteria({ targetComplianceGain: v }), percent: true, suffix: 'pts', max: 1 }}
          />
          <Criterion label="Annual net benefit is above zero" checked={config.criteria.positiveNetBenefit} onCheck={(on) => set.criteria({ positiveNetBenefit: on })} />
          <Criterion label="Human hours fall without more rework" checked={config.criteria.lessWorkNoMoreRework} onCheck={(on) => set.criteria({ lessWorkNoMoreRework: on })} />
        </div>
      </Card>

      {problems.length > 0 && (
        <ul className="problems">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <div className="actions">
        <Button appearance="primary" isDisabled={problems.length > 0} onClick={() => setReviewing(true)}>
          Review inputs
        </Button>
        <Button onClick={onCancel}>
          Cancel
        </Button>
        {onDeleteDraft && (
          <span className="actions-end">
            <Button onClick={onDeleteDraft}>Delete draft</Button>
          </span>
        )}
      </div>
    </div>
  );
}

/** One success criterion. Where it takes a figure, the figure finishes its sentence, and waits until it is ticked. */
function Criterion({ label, checked, onCheck, figure }: {
  label: string;
  checked: boolean;
  onCheck: (on: boolean) => void;
  figure?: { label: string; value: number; onChange: (value: number) => void; percent?: boolean; suffix?: string; max?: number };
}) {
  const id = useId();
  return (
    <div className="criterion">
      <label>
        <input type="checkbox" checked={checked} onChange={(e) => onCheck(e.target.checked)} /> {label}
      </label>
      {figure && (
        <span className="criterion-figure">
          <label className="visually-hidden" htmlFor={id}>
            {figure.label}
          </label>
          <NumberInput id={id} value={figure.value} onChange={figure.onChange} percent={figure.percent} suffix={figure.suffix} max={figure.max} isDisabled={!checked} />
        </span>
      )}
    </div>
  );
}

/** How many runs, in three choices. More runs pin the averages down more closely, and take longer. */
const RUN_DEPTHS = [
  { value: 30, label: 'Quick', note: 'A first look. The averages are the least precise.' },
  { value: 100, label: 'Standard', note: 'Precise enough for most decisions.' },
  { value: 500, label: 'Thorough', note: 'Pins the averages down about twice as closely as Standard, and takes a little longer.' },
] as const;

/** None, half, or all of the released time counted as savings. */
const SAVINGS = [
  { value: 0, label: 'None' },
  { value: 0.5, label: 'Half' },
  { value: 1, label: 'All' },
] as const;

function RunsField({ config, onRuns, label = 'Runs' }: { config: SimulationConfig; onRuns: (runs: number) => void; label?: string }) {
  const n = config.run.replications;
  return (
    <PresetField
      label={label}
      value={n}
      presets={RUN_DEPTHS}
      onChange={(v) => onRuns(Math.round(v))}
      custom={{ label: 'Number of runs', min: 10, max: MAX_REPLICATIONS }}
      hint={`${n} runs of ${config.run.days} days, each with different random variation. ${RUN_DEPTHS.find((d) => d.value === n)?.note ?? 'More runs pin the averages down more closely.'}`}
    />
  );
}

function Review({ name, config, setup, draft, problems, onCancel, onBack, onRun, onRuns, busy }: { problems: string[]; onCancel: () => void; name: string; config: SimulationConfig; setup: SimulationSetup; draft?: TechnologyDraft; onBack: () => void; onRun: () => void; onRuns: (runs: number) => void; busy: boolean }) {
  const t = config.technology;
  const o = config.operations;
  const schedule = scheduleOf(config);
  const target = setup.states.find((s) => s.id === t.targetStateId)?.name;
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const labels = draft ? aiLabels(draft, t) : [];
  const ai = (...fields: string[]) => fields.some((field) => labels.includes(field));
  const stateName = (id: string | null) => (id === null ? 'every activity' : `"${setup.states.find((s) => s.id === id)?.name ?? 'Unknown'}"`);
  const rows: [string, string, boolean?][] = [
    ['Simulation', name],
    ['Success criteria', criteriaText(config)],
    ['Technology', `${t.name}: ${MODES.find((m) => m.value === t.mode)!.label.toLowerCase()} on "${target}"`, ai('mode', 'targetStateId', 'category')],
    ['Handles, gets right', `${pct(t.adoptionRate)} of cases, ${pct(t.successRate)} correct, ${t.techMinutes} min each`, ai('adoptionRate', 'successRate', 'techMinutes')],
    ['Time it removes', t.mode === 'auto_resolve' ? 'Successful cases go straight to resolution after any review' : `${t.mode === 'assist' ? `${pct(t.humanTimeSaved)} of hands-on time, ` : ''}${pct(t.waitingReduction)} of waiting`, t.mode === 'auto_resolve' ? ai('mode') : ai(...(t.mode === 'assist' ? (['humanTimeSaved'] as const) : []), 'waitingReduction')],
    ['People check', `${pct(t.reviewRate)} of successful outputs, ${t.reviewMinutes} min each. Failures cost ${t.recoveryMinutes} min extra.`, ai('reviewRate', 'reviewMinutes', 'recoveryMinutes')],
    ['Team', `${schedule.enabled ? `${o.peopleAvailable} people working ${describeSchedule(schedule)}` : `${o.peopleAvailable} people available at any moment`}${o.roles?.enabled && setup.dependencies ? `, in roles: ${setup.dependencies.roles.map((r) => `${roleLabels(setup.dependencies!.roles)[r.id]} ${o.roles!.people[r.id] ?? 0}`).join(', ')}` : ''}`],
    ...(setup.dependencies && (setup.dependencies.blocked.cases > 0 || setup.dependencies.children.cases > 0)
      ? [['Waiting work', `${o.dependencies?.blocked ? 'Blocked work waits' : 'Blocked work does not wait'} for what it waits on; ${o.dependencies?.children ? 'larger items wait' : 'larger items do not wait'} for their parts`] as [string, string]]
      : []),
    ['Workload', `${(setup.observed.arrivalsPerDay * (1 + o.workloadChange)).toFixed(1)} new cases a day`],
    ['Costs', `${formatMoney(o.hourlyCost)} an hour; ${formatMoney(t.implementationCost)} to implement; ${formatMoney(t.monthlyCost)} a month; ${formatMoney(t.costPerCase)} a case`, ai('implementationCost', 'monthlyCost', 'costPerCase')],
    ...(t.sideEffects ?? []).map((effect, i): [string, string, boolean] => [`New time: ${effect.label}`, describeEffect(effect, stateName, o.peopleAvailable), ai(`sideEffects.${i}`)]),
    ['Savings counted', o.savingsRealization === 0 ? 'None. Freed hours add capacity, but the full technology cost remains.' : `${pct(o.savingsRealization)} of released time, assuming avoided hiring or overtime`],
    ['Staffing basis', `${setup.observed.distinctActors} people moved work in history. ${o.peopleFrom === 'teams' ? 'You chose the linked roster size.' : 'Concurrent staffing is assumed.'} Check shifts and other commitments.`],
    ['Resolution target', `${o.resolutionTargetHours} hours`],
    ['Hands-on time per visit', setup.states.filter((s) => s.category !== 'done').map((s) => `${s.name} ${o.workMinutes[s.id] ?? 0} min`).join(' · ')],
    ['Run settings', `${config.run.days} days, ${config.run.replications} runs, seed ${config.run.seed}. Then each of 7 inputs is varied, and the baseline is checked against later history when enough data is available.`],
  ];
  return (
    <Card title="Review before running" action={<Button isDisabled={busy} onClick={onCancel}>All simulations</Button>} subtitle={setup.sample ? 'Sample history and editable assumptions. Choose Change inputs to adjust any figure.' : 'Plaudit never changes anything in Jira.'}>
      <dl className="review">
        {rows.map(([term, value, estimated], index) => (
          <div key={term + index}>
            <dt>{term}</dt>
            <dd>
              {estimated && <SourceTag source="ai_estimate" />}
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="run-depth">
        <RunsField config={config} onRuns={onRuns} label="How many runs" />
      </div>
      {problems.length > 0 && <p role="alert" className="scope-problem">{problems.join(' ')}</p>}
      <div className="actions">
        <Button appearance="primary" isDisabled={problems.length > 0} isLoading={busy} onClick={onRun}>
          Run simulation
        </Button>
        <Button isDisabled={busy} onClick={onBack}>
          Change inputs
        </Button>
      </div>
    </Card>
  );
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

function performanceSummary(t: TechnologyConfig, labels: readonly string[]): string {
  const parts = [
    `${t.techMinutes} min per case`,
    t.mode === 'assist' ? `saves ${pct(t.humanTimeSaved)} of hands-on time` : null,
    t.mode !== 'auto_resolve' ? `removes ${pct(t.waitingReduction)} of waiting` : null,
    t.reviewRate > 0 ? `${pct(t.reviewRate)} checked for ${t.reviewMinutes} min` : 'nothing checked',
    `${t.recoveryMinutes} min extra when it fails`,
  ].filter(Boolean);
  const ai = ['category', 'techMinutes', 'humanTimeSaved', 'waitingReduction', 'reviewRate', 'reviewMinutes', 'recoveryMinutes'].filter((f) => labels.includes(f)).length;
  return `${parts.join(', ')}.${ai > 0 ? ` ${ai} AI ${ai === 1 ? 'estimate' : 'estimates'} inside.` : ''}`;
}

/** Closed, the card still says when the AI drafted some of it, as How it performs does. */
function effectsSummary(effects: readonly SideEffect[], ai: number): string {
  if (effects.length === 0) return 'None yet. Add learning time, a new step such as complaints, or training.';
  return `${effects.length} added: ${effects.map((e) => e.label).join(', ')}.${ai > 0 ? ` ${ai} AI ${ai === 1 ? 'estimate' : 'estimates'} inside.` : ''}`;
}

function teamSummary(config: SimulationConfig, setup: SimulationSetup, workPerDay: number): string {
  const o = config.operations;
  const schedule = scheduleOf(config);
  const roles = o.roles?.enabled ? Object.keys(o.roles.people).length : 0;
  const holds = [o.dependencies?.blocked && 'blocked work held', o.dependencies?.children && 'larger items held'].filter(Boolean).join(', ');
  const working = setup.states.filter((s) => (o.workMinutes[s.id] ?? 0) > 0);
  const measured = working.filter((s) => s.workSource === 'measured' && o.workMinutes[s.id] === s.defaultWorkMinutes).length;
  return [
    `${o.peopleAvailable} ${o.peopleAvailable === 1 ? 'person' : 'people'} at once${roles > 1 ? ` in ${roles} roles` : ''} (${setup.observed.distinctActors} in history)`,
    schedule.enabled ? describeSchedule(schedule) : 'around the clock',
    holds || null,
    `about ${formatCount(Math.round(workPerDay / 60))} hours of hands-on work a day${!measured ? ', assumed' : measured === working.length ? ', measured' : ', partly assumed'}`,
  ]
    .filter(Boolean)
    .join(', ')
    .replace(/^./, (c) => c.toUpperCase()) + '.';
}

function runSummary(config: SimulationConfig): string {
  const c = config.criteria;
  const criteria = [
    c.medianReduction !== null && `median time falls ${pct(c.medianReduction)}`,
    c.targetComplianceGain !== null && `${pct(c.targetComplianceGain)} more resolved in time`,
    c.positiveNetBenefit && 'pays for itself in a year',
    c.lessWorkNoMoreRework && 'less work without more rework',
  ].filter(Boolean);
  return `Success: ${criteria.length > 0 ? criteria.join(', ') : 'no criteria chosen'}. ${config.run.replications} runs of ${config.run.days} days.`;
}
