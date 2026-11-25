import Button from '@atlaskit/button/new';
import Select from '@atlaskit/select';
import Textfield from '@atlaskit/textfield';
import { useMemo, useState, type ReactNode } from 'react';
import type { InterventionMode, SimulationConfig, SimulationSetup } from '../../../../../shared/schemas/simulation';
import { Card } from '../../components/Card';
import { NumberField } from '../../components/NumberField';
import { SourceTag } from '../../components/SourceTag';
import { formatCount, formatDuration, formatMoney } from '../../utils/format';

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

/** Busiest acceptable team, matching the backend's calibration ceiling. */
const MAX_UTILIZATION = 0.85;

export function SimulationForm({ setup, initial, initialName, onSubmit, onCancel, busy }: {
  setup: SimulationSetup;
  initial: SimulationConfig;
  initialName: string;
  onSubmit: (name: string, config: SimulationConfig) => void;
  onCancel: () => void;
  busy: boolean;
}) {
  const [name, setName] = useState(initialName);
  const [config, setConfig] = useState(initial);
  const [reviewing, setReviewing] = useState(false);
  const t = config.technology;
  const o = config.operations;
  const set = {
    tech: (patch: Partial<SimulationConfig['technology']>) => setConfig((c) => ({ ...c, technology: { ...c.technology, ...patch } })),
    ops: (patch: Partial<SimulationConfig['operations']>) => setConfig((c) => ({ ...c, operations: { ...c.operations, ...patch } })),
    run: (patch: Partial<SimulationConfig['run']>) => setConfig((c) => ({ ...c, run: { ...c.run, ...patch } })),
    criteria: (patch: Partial<SimulationConfig['criteria']>) => setConfig((c) => ({ ...c, criteria: { ...c.criteria, ...patch } })),
  };

  const activities = setup.states.filter((s) => s.category !== 'done');
  const targets = activities.map((s) => ({
    value: s.id,
    label: `${s.name}${s.medianSojournSeconds !== null ? `, median ${formatDuration(s.medianSojournSeconds)}` : ''}`,
  }));
  const workPerDay = useMemo(
    () => setup.states.reduce((sum, s) => sum + s.visitsPerDay * (o.workMinutes[s.id] ?? 0), 0) * (1 + o.workloadChange),
    [setup.states, o.workMinutes, o.workloadChange],
  );
  const neededPeople = Math.max(1, Math.ceil(workPerDay / (1440 * MAX_UTILIZATION)));
  const problems = [
    !name.trim() && 'Give the simulation a name.',
    !activities.some((s) => s.id === t.targetStateId) && 'Choose the activity the technology acts on.',
    !t.name.trim() && 'Name the technology.',
  ].filter(Boolean) as string[];

  if (reviewing) {
    return <Review name={name} config={config} setup={setup} onBack={() => setReviewing(false)} onRun={() => onSubmit(name.trim(), config)} busy={busy} />;
  }

  return (
    <div className="stack">
      <Card title="1. The technology" subtitle="Describe the technology you are considering. Its performance figures are your assumptions until it is measured in a pilot.">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="sim-name">Simulation name</label>
            <Textfield id="sim-name" value={name} isCompact maxLength={80} onChange={(e) => setName((e.target as HTMLInputElement).value)} />
          </div>
          <div className="field">
            <label htmlFor="tech-name">Technology name</label>
            <Textfield id="tech-name" value={t.name} isCompact maxLength={80} onChange={(e) => set.tech({ name: (e.target as HTMLInputElement).value })} />
          </div>
          <div className="field">
            <label htmlFor="tech-category">Kind of technology</label>
            <Select inputId="tech-category" options={[...CATEGORIES]} value={CATEGORIES.find((c) => c.value === t.category)} onChange={(v) => v && set.tech({ category: v.value })} isSearchable={false} />
          </div>
          <div className="field">
            <label htmlFor="tech-target">Activity it acts on</label>
            <Select inputId="tech-target" options={targets} value={targets.find((x) => x.value === t.targetStateId) ?? null} onChange={(v) => v && set.tech({ targetStateId: v.value })} placeholder="Choose an activity" />
          </div>
        </div>
        <fieldset className="modes">
          <legend>How it helps</legend>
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
          <NumberField label="Cases it handles" value={t.adoptionRate} onChange={(v) => set.tech({ adoptionRate: v })} percent max={1} hint="Of cases reaching the activity" />
          <NumberField label="Cases it gets right" value={t.successRate} onChange={(v) => set.tech({ successRate: v })} percent max={1} hint="Of the cases it handles" />
          <NumberField label="Its processing time" value={t.techMinutes} onChange={(v) => set.tech({ techMinutes: v })} suffix="min" step={0.5} hint="Per case" />
          {t.mode === 'assist' && <NumberField label="Hands-on time it saves" value={t.humanTimeSaved} onChange={(v) => set.tech({ humanTimeSaved: v })} percent max={1} />}
          {t.mode !== 'auto_resolve' && (
            <NumberField label="Waiting it removes" value={t.waitingReduction} onChange={(v) => set.tech({ waitingReduction: v })} percent max={1} hint="Of the time nobody is working on the case" />
          )}
          <NumberField label="Outputs a person checks" value={t.reviewRate} onChange={(v) => set.tech({ reviewRate: v })} percent max={1} />
          <NumberField label="Time to check one" value={t.reviewMinutes} onChange={(v) => set.tech({ reviewMinutes: v })} suffix="min" />
          <NumberField label="Extra time when it fails" value={t.recoveryMinutes} onChange={(v) => set.tech({ recoveryMinutes: v })} suffix="min" hint="On top of doing the work by hand" />
        </div>
      </Card>

      <Card title="2. Team and workload" subtitle="Hands-on time is the time a person actively works on a visit. Plaudit cannot see it in Jira unless time is logged, so check these figures.">
        <div className="form-grid">
          <NumberField
            label="People available at any moment"
            value={o.peopleAvailable}
            onChange={(v) => set.ops({ peopleAvailable: Math.max(1, Math.round(v)) })}
            min={1}
            hint={
              <>
                <SourceTag source={setup.sources.peopleAvailable} />
                The workload below needs at least {neededPeople}.
              </>
            }
          />
          <NumberField label="Workload change" value={o.workloadChange} onChange={(v) => set.ops({ workloadChange: v })} percent min={-0.9} max={5} hint={`Observed ${setup.observed.arrivalsPerDay.toFixed(1)} new cases a day`} />
          <NumberField label="Resolution target" value={o.resolutionTargetHours} onChange={(v) => set.ops({ resolutionTargetHours: v })} suffix="hours" min={0.25} hint="For the share resolved in time" />
        </div>
        <h3 className="section-title">
          Hands-on minutes per visit <SourceTag source={setup.sources.workMinutes} />
        </h3>
        <div className="work-grid">
          {activities.map((s) => (
            <NumberField
              key={s.id}
              label={s.name}
              value={o.workMinutes[s.id] ?? 0}
              onChange={(v) => set.ops({ workMinutes: { ...o.workMinutes, [s.id]: Math.max(0, v) } })}
              suffix="min"
              hint={`${s.visitsPerDay.toFixed(1)} visits a day${s.medianSojournSeconds !== null ? `, median stay ${formatDuration(s.medianSojournSeconds)}` : ''}`}
            />
          ))}
        </div>
        <p className="muted">About {formatCount(Math.round(workPerDay / 60))} hours of hands-on work a day.</p>
      </Card>

      <Card title="3. Costs">
        <div className="form-grid">
          <NumberField label="Cost of an hour of work" value={o.hourlyCost} onChange={(v) => set.ops({ hourlyCost: v })} suffix="$" hint="Including overheads" />
          <NumberField label="Implementation, one time" value={t.implementationCost} onChange={(v) => set.tech({ implementationCost: v })} suffix="$" step={100} />
          <NumberField label="Subscription, per month" value={t.monthlyCost} onChange={(v) => set.tech({ monthlyCost: v })} suffix="$" step={10} />
          <NumberField label="Cost per case handled" value={t.costPerCase} onChange={(v) => set.tech({ costPerCase: v })} suffix="$" step={0.01} />
          <NumberField
            label="Released time that becomes savings"
            value={o.savingsRealization}
            onChange={(v) => set.ops({ savingsRealization: v })}
            percent
            max={1}
            hint="For example, by not hiring. Freed time that people spend on other work is not cash."
          />
        </div>
      </Card>

      <Card title="4. Simulation and success criteria" subtitle="A pilot counts as a success only if every chosen criterion is met.">
        <div className="form-grid">
          <NumberField label="Days simulated" value={config.run.days} onChange={(v) => set.run({ days: Math.round(v) })} min={7} max={180} hint="After a 14-day warm-up" />
          <NumberField label="Runs" value={config.run.replications} onChange={(v) => set.run({ replications: Math.round(v) })} min={10} max={200} hint="Each with different random variation" />
          <NumberField label="Random seed" value={config.run.seed} onChange={(v) => set.run({ seed: Math.max(0, Math.round(v)) })} hint="The same seed gives the same results" />
        </div>
        <div className="criteria">
          <Criterion label="Median resolution time falls by at least" checked={config.criteria.medianReduction !== null} onCheck={(on) => set.criteria({ medianReduction: on ? 0.2 : null })}>
            {config.criteria.medianReduction !== null && <NumberField label="Reduction" value={config.criteria.medianReduction} onChange={(v) => set.criteria({ medianReduction: v })} percent max={1} />}
          </Criterion>
          <Criterion label="Cases resolved within target rise by at least" checked={config.criteria.targetComplianceGain !== null} onCheck={(on) => set.criteria({ targetComplianceGain: on ? 0.1 : null })}>
            {config.criteria.targetComplianceGain !== null && (
              <NumberField label="Points" value={config.criteria.targetComplianceGain} onChange={(v) => set.criteria({ targetComplianceGain: v })} percent max={1} />
            )}
          </Criterion>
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
        <Button appearance="subtle" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function Criterion({ label, checked, onCheck, children }: { label: string; checked: boolean; onCheck: (on: boolean) => void; children?: ReactNode }) {
  return (
    <div className="criterion">
      <label>
        <input type="checkbox" checked={checked} onChange={(e) => onCheck(e.target.checked)} /> {label}
      </label>
      {children}
    </div>
  );
}

function Review({ name, config, setup, onBack, onRun, busy }: { name: string; config: SimulationConfig; setup: SimulationSetup; onBack: () => void; onRun: () => void; busy: boolean }) {
  const t = config.technology;
  const o = config.operations;
  const target = setup.states.find((s) => s.id === t.targetStateId)?.name;
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const rows: [string, string][] = [
    ['Simulation', name],
    ['Technology', `${t.name}: ${MODES.find((m) => m.value === t.mode)!.label.toLowerCase()} on "${target}"`],
    ['Handles, gets right', `${pct(t.adoptionRate)} of cases, ${pct(t.successRate)} correct, ${t.techMinutes} min each`],
    ['People check', `${pct(t.reviewRate)} of outputs, ${t.reviewMinutes} min each; failures cost ${t.recoveryMinutes} min extra`],
    ['Team', `${o.peopleAvailable} people available at any moment`],
    ['Workload', `${(setup.observed.arrivalsPerDay * (1 + o.workloadChange)).toFixed(1)} new cases a day`],
    ['Costs', `${formatMoney(o.hourlyCost)} an hour; ${formatMoney(t.implementationCost)} to implement; ${formatMoney(t.monthlyCost)} a month; ${formatMoney(t.costPerCase)} a case`],
    ['Savings counted', `${pct(o.savingsRealization)} of released time`],
    ['Run settings', `${config.run.days} days, ${config.run.replications} runs, seed ${config.run.seed}`],
  ];
  return (
    <Card title="Review before running" subtitle="Results are estimates that depend on these inputs. Plaudit does not change anything in Jira.">
      <dl className="review">
        {rows.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="actions">
        <Button appearance="primary" isLoading={busy} onClick={onRun}>
          Run simulation
        </Button>
        <Button appearance="subtle" onClick={onBack}>
          Change inputs
        </Button>
      </div>
    </Card>
  );
}
