import Button from '@atlaskit/button/new';
import SectionMessage from '@atlaskit/section-message';
import Select from '@atlaskit/select';
import { useEffect, useRef, useState } from 'react';
import type { SimulationRunView, SimulationSetup, SimulationSummary } from '../../../../../shared/schemas/simulation';
import { Card } from '../../components/Card';
import { CardSkeleton, LoadingRegion, useDelayed } from '../../components/Loading';
import { DataTable } from '../../components/DataTable';
import { api, type ApiRequestError } from '../../services/api';
import { formatDateTime, formatHours, formatMoney, formatPercent } from '../../utils/format';
import { describeEffect, describeSchedule, scheduleOf } from './inputs';
import { roleLabels } from '../../../../../shared/roles';

const VERDICT = { proceed_to_pilot: 'Proceed to a controlled pilot', revise_technology: 'Revise the technology', gather_evidence: 'Gather more evidence' } as const;
const MODE = { automate: 'Does the work', assist: 'Speeds people up', auto_resolve: 'Resolves cases outright' } as const;

export interface CompareRow {
  section: 'Inputs' | 'Outcomes';
  label: string;
  first: string;
  second: string;
  /** Second minus first, for outcomes measured on a scale. */
  change?: string;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
const signedPct = (n: number) => (Math.round(n * 100) === 0 ? '0%' : `${n > 0 ? '+' : '-'}${Math.abs(Math.round(n * 100))}%`);
const signedPoints = (n: number) => (Math.round(n * 100) === 0 ? '0 pts' : `${n > 0 ? '+' : '-'}${Math.abs(Math.round(n * 100))} pts`);
const signedMoney = (n: number) => (formatMoney(Math.abs(n)) === '$0' ? '$0' : `${n > 0 ? '+' : '-'}${formatMoney(Math.abs(n))}`);
const signedHours = (n: number) => (!Number.isFinite(n) ? 'Unknown' : formatHours(Math.abs(n)) === formatHours(0) ? formatHours(0) : `${n > 0 ? '+' : '-'}${formatHours(Math.abs(n))}`);

/** Every input and headline outcome of two finished runs, side by side. */
export function compareRows(a: SimulationRunView, b: SimulationRunView, setup: SimulationSetup | null): CompareRow[] {
  const state = (id: string | null) => setup?.states.find((s) => s.id === id)?.name ?? 'Unknown activity';
  const roleName = setup?.dependencies ? roleLabels(setup.dependencies.roles) : {};
  const input = (label: string, f: (r: SimulationRunView) => string): CompareRow => ({ section: 'Inputs', label, first: f(a), second: f(b) });
  const outcome = (label: string, f: (r: SimulationRunView) => string, value?: (r: SimulationRunView) => number, change?: (d: number) => string): CompareRow => {
    const row: CompareRow = { section: 'Outcomes', label, first: f(a), second: f(b) };
    if (value && change) {
      const d = value(b) - value(a);
      if (Number.isFinite(d)) row.change = change(d);
    }
    return row;
  };
  const t = (r: SimulationRunView) => r.config.technology;
  const o = (r: SimulationRunView) => r.config.operations;
  const res = (r: SimulationRunView) => r.results!;
  const medianChange = (r: SimulationRunView) => res(r).technology.medianResolutionHours.mean / res(r).baseline.medianResolutionHours.mean - 1;
  const holdoutError = (r: SimulationRunView) => res(r).validation.holdout?.measures.find((m) => m.unit === 'hours')?.error ?? null;
  const hands = (r: SimulationRunView) =>
    (setup?.states ?? [])
      .filter((s) => s.category !== 'done')
      .map((s) => `${s.name} ${o(r).workMinutes[s.id] ?? 0}`)
      .join(', ') || 'Unknown';

  return [
    input('Technology', (r) => t(r).name),
    input('Acts on', (r) => state(t(r).targetStateId)),
    input('How it helps', (r) => MODE[t(r).mode]),
    input('Cases it handles', (r) => pct(t(r).adoptionRate)),
    input('Cases it gets right', (r) => pct(t(r).successRate)),
    input('Its processing time', (r) => `${t(r).techMinutes} min`),
    input('Hands-on time it saves', (r) => (t(r).mode === 'assist' ? pct(t(r).humanTimeSaved) : 'Not used')),
    input('Waiting it removes', (r) => (t(r).mode === 'auto_resolve' ? 'Not used' : pct(t(r).waitingReduction))),
    input('Outputs a person checks', (r) => `${pct(t(r).reviewRate)}, ${t(r).reviewMinutes} min each`),
    input('Extra time when it fails', (r) => `${t(r).recoveryMinutes} min`),
    input('Technology costs', (r) => `${formatMoney(t(r).implementationCost)} once, ${formatMoney(t(r).monthlyCost)} a month, ${formatMoney(t(r).costPerCase)} a case`),
    input('People', (r) => String(o(r).peopleAvailable)),
    input('Roles', (r) => (o(r).roles?.enabled ? Object.entries(o(r).roles!.people).map(([id, n]) => `${roleName[id] ?? id.replace('role-', 'Role ')} ${n}`).join(', ') : 'One shared team')),
    input('Work that waits', (r) => {
      const d = o(r).dependencies;
      if (!d) return 'Not held';
      return [d.blocked ? 'blocked work held' : null, d.children ? 'larger items held' : null].filter(Boolean).join(', ') || 'Not held';
    }),
    input('Working hours', (r) => describeSchedule(scheduleOf(r.config))),
    input('Hands-on minutes per visit', hands),
    input('Workload change', (r) => signedPct(o(r).workloadChange)),
    input('Resolution target', (r) => `${o(r).resolutionTargetHours} hours`),
    input('Cost of an hour of work', (r) => formatMoney(o(r).hourlyCost)),
    input('Released time that becomes savings', (r) => pct(o(r).savingsRealization)),
    input('New time it adds', (r) => (t(r).sideEffects ?? []).map((e) => `${e.label}: ${describeEffect(e, (id) => (id === null ? 'every activity' : `"${state(id)}"`), o(r).peopleAvailable)}`).join('; ') || 'None'),
    input('AI estimates left unchanged', (r) => String((r.aiEstimatedFields ?? []).length)),
    input('Run settings', (r) => `${r.config.run.days} days, ${r.config.run.replications} runs, seed ${r.config.run.seed}`),
    outcome('Recommendation', (r) => VERDICT[res(r).recommendation.verdict]),
    outcome('Median resolution, with technology', (r) => formatHours(res(r).technology.medianResolutionHours.mean), (r) => res(r).technology.medianResolutionHours.mean, signedHours),
    outcome('Median resolution, change from its baseline', (r) => signedPct(medianChange(r)), medianChange, signedPoints),
    outcome('Hands-on hours a month, with technology', (r) => String(Math.round(res(r).technology.humanHoursPerMonth.mean)), (r) => res(r).technology.humanHoursPerMonth.mean, (d) => `${d > 0 ? '+' : ''}${Math.round(d)}`),
    outcome('Resolved within target, with technology', (r) => formatPercent(res(r).technology.targetCompliance.mean), (r) => res(r).technology.targetCompliance.mean, signedPoints),
    outcome('Hands-on hours a month added by new time', (r) => String(Math.round((res(r).sideEffects ?? []).reduce((sum, e) => sum + (e.hoursPerMonth?.mean ?? 0), 0)))),
    outcome('Annual net benefit', (r) => formatMoney(res(r).financial.annualNetBenefit.mean), (r) => res(r).financial.annualNetBenefit.mean, signedMoney),
    outcome('Annual net benefit, 90% of runs', (r) => `${formatMoney(res(r).financial.annualNetBenefit.p5)} to ${formatMoney(res(r).financial.annualNetBenefit.p95)}`),
    outcome('Annual net benefit, 95% confidence interval', (r) => {
      const ci = res(r).financial.annualNetBenefit.ci95;
      return ci ? `${formatMoney(ci[0])} to ${formatMoney(ci[1])}` : 'Not calculated';
    }),
    outcome('Data confidence, heuristic', (r) => ({ high: 'High', medium: 'Medium', low: 'Low' })[res(r).confidence?.data.level ?? 'none' as never] ?? 'Not rated'),
    outcome('Payback', (r) => (res(r).financial.paybackMonths === null ? 'Does not pay back' : `${Math.round(res(r).financial.paybackMonths! * 10) / 10} months`)),
    outcome('Meets every success criterion', (r) => (res(r).probabilityOfSuccess === null ? 'No criteria' : formatPercent(res(r).probabilityOfSuccess!))),
    outcome('Baseline against later history, median', (r) => {
      const e = holdoutError(r);
      return e === null ? 'Not checked' : `${e > 0 ? '+' : ''}${Math.round(e * 100)}%`;
    }),
  ];
}

export function CompareRuns({ projectId, runs, setup, onBack }: { projectId: string; runs: SimulationSummary[]; setup: SimulationSetup | null; onBack: () => void }) {
  const finished = runs.filter((r) => r.status === 'completed');
  const options = finished.map((r) => ({ value: r.id, label: `${r.name}, ${formatDateTime(r.createdAt)}` }));
  const [ids, setIds] = useState<[string | undefined, string | undefined]>([finished[1]?.id, finished[0]?.id]);
  const [views, setViews] = useState<Record<string, SimulationRunView>>({});
  const [error, setError] = useState<string | null>(null);
  // Each run is fetched once, however often the choice changes.
  const requested = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => {
    // Set again on mount, because React's strict mode mounts twice in development.
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    for (const id of ids) {
      if (!id || requested.current.has(id)) continue;
      requested.current.add(id);
      api.simulation(projectId, id).then(
        (view) => mounted.current && setViews((current) => ({ ...current, [id]: view })),
        (cause: ApiRequestError) => mounted.current && setError(cause.message),
      );
    }
  }, [projectId, ids]);

  const [a, b] = ids.map((id) => (id ? views[id] : undefined));
  const rows = a?.results && b?.results ? compareRows(a, b, setup) : null;
  const differing = rows?.filter((r) => r.section === 'Inputs' && r.first !== r.second).length ?? 0;
  const [allInputs, setAllInputs] = useState(false);

  return (
    <div className="stack">
      <div className="run-head">
        <Button appearance="subtle" onClick={onBack}>
          All simulations
        </Button>
        <h2 className="run-title">Compare simulations</h2>
      </div>
      {error && (
        <SectionMessage appearance="error" title="A simulation could not be loaded">
          <p>{error}</p>
        </SectionMessage>
      )}
      <Card title="Choose two finished simulations">
        <div className="compare-pickers">
          {(['First', 'Second'] as const).map((label, i) => (
            <div className="field" key={label}>
              <label htmlFor={`compare-${i}`}>{label}</label>
              <Select
                inputId={`compare-${i}`}
                options={options}
                value={options.find((o) => o.value === ids[i]) ?? null}
                onChange={(v) => v && setIds((current) => (i === 0 ? [v.value, current[1]] : [current[0], v.value]))}
                placeholder="Choose a simulation"
                // Long names wrap instead of being cut off.
                styles={{ singleValue: (base) => ({ ...base, whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip' }) }}
              />
            </div>
          ))}
        </div>
      </Card>
      {ids[0] && ids[1] && !rows && !error && <CompareLoading />}
      {rows && a && b && (
        <Card title={`${a.name} and ${b.name}`} subtitle={differing === 0 ? 'The inputs are identical.' : `${differing} ${differing === 1 ? 'input differs' : 'inputs differ'}.`}>
          {(['Outcomes', 'Inputs'] as const).map((section) => (
            <div key={section} className="compare-section">
              <h3 className="section-title">{section === 'Inputs' && !allInputs && differing > 0 ? 'Inputs that differ' : section}</h3>
              <DataTable
                label={`${section} of ${a.name} and ${b.name}`}
                rows={rows.filter((r) => r.section === section && (section === 'Outcomes' || allInputs || differing === 0 || r.first !== r.second))}
                rowKey={(r) => r.label}
                stack="wide"
                pageSize={40}
                columns={[
                  { key: 'label', label: 'Measure', heading: true, cell: (r) => r.label },
                  { key: 'first', label: a.name, cell: (r) => r.first },
                  { key: 'second', label: b.name, cell: (r) => (r.first === r.second ? r.second : <strong>{r.second}</strong>) },
                  {
                    key: 'change',
                    label: section === 'Inputs' ? 'Same or changed' : 'Difference',
                    numeric: section === 'Outcomes',
                    cell: (r) => r.change ?? (r.first === r.second ? <span className="muted">Same</span> : <span className="diff-tag">Changed</span>),
                  },
                ]}
              />
              {section === 'Inputs' && differing > 0 && (
                <span className="compare-more">
                <Button appearance="subtle" spacing="compact" onClick={() => setAllInputs(!allInputs)}>
                  {allInputs ? 'Show only inputs that differ' : 'Show all inputs'}
                </Button>
                </span>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

function CompareLoading() {
  const show = useDelayed(true);
  if (!show) return null;
  return (
    <LoadingRegion label="Loading both simulations">
      <CardSkeleton rows={8} titleWidth="45%" />
    </LoadingRegion>
  );
}
