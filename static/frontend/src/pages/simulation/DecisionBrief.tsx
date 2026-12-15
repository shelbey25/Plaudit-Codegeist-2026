import Button from '@atlaskit/button/new';
import { useRef, useState } from 'react';
import type { SimulationRunView } from '../../../../../shared/schemas/simulation';
import { Card } from '../../components/Card';
import { formatHours, formatMoney, formatPercent } from '../../utils/format';
import { criteriaText, describeSchedule, scheduleOf } from './inputs';
import { trust, whatWouldChange } from './Answer';

const nextStep = {
  proceed_to_pilot: 'Run a controlled pilot. Review a representative sample before human corrections and track time spent fixing mistakes.',
  revise_technology: 'Revise the offer before a pilot. Compare the next proposal on the same history, changing one input at a time.',
  gather_evidence: 'Gather more evidence. Check staffing and hands-on time with the team, then rerun with verified inputs.',
};

/** Uses only this saved run, so a new import cannot change a previously generated brief. */
export function decisionBrief(run: SimulationRunView): string {
  const { technology: t, operations: o, run: settings } = run.config;
  const r = run.results!;
  const f = r.financial;
  const net = f.annualNetBenefit;
  const scope = r.assumptions.find((a) => a.label === 'Routes between statuses and time per visit')?.value;
  const tool = r.assumptions.find((a) => a.label === 'Technology')?.value ?? t.name;
  const criteria = criteriaText(run.config);
  const work = Math.round(f.releasedHoursPerMonth.mean * 10) / 10;
  const ai = run.aiEstimatedFields?.length ?? 0;
  const aiNotice = ai ? `Verify ${ai} unchanged AI estimate${ai === 1 ? '' : 's'} in the assumptions before relying on this result.` : '';
  return [
    run.sampleHistory ? 'SAMPLE HISTORY • Fictional service desk. For practice only.' : 'Jira project history • Modeled estimates',
    `Plaudit decision brief • ${run.name}`,
    `${settings.replications} paired simulations of ${settings.days} days. Model version ${run.modelVersion}.`,
    ...(scope ? [`History in UTC • ${scope}`] : []),
    nextStep[r.recommendation.verdict],
    '',
    'Estimated impact',
    `Median resolution time changes from ${formatHours(r.baseline.medianResolutionHours.mean)} to ${formatHours(r.technology.medianResolutionHours.mean)}. The tool ${work >= 0 ? 'frees' : 'adds'} ${Math.abs(work)} hands-on ${Math.abs(work) === 1 ? 'hour' : 'hours'} per month.`,
    `First-year net benefit averages ${formatMoney(net.mean)}. The middle 90% of simulations range from ${formatMoney(net.p5)} to ${formatMoney(net.p95)}.`,
    f.paybackMonths == null ? 'No projected payback.' : `Estimated payback in ${Math.round(f.paybackMonths * 10) / 10} months.`,
    r.probabilityOfSuccess == null ? criteria : `Success criteria • ${criteria}. All criteria were met in ${formatPercent(r.probabilityOfSuccess)} of simulations.`,
    trust(r) + ' Results depend on the assumptions below.',
    '',
    'Assumptions to verify',
    `${tool}. The tool handles ${formatPercent(t.adoptionRate)} of eligible cases at ${formatPercent(t.successRate)} accuracy.`,
    `The model assumes ${o.peopleAvailable} ${o.peopleAvailable === 1 ? 'person is' : 'people are'} available at once, ${describeSchedule(scheduleOf(run.config))}.${o.peopleFrom === 'teams' ? ' Confirm that the linked roster can cover these hours.' : ''}`,
    `Costs include ${formatMoney(t.implementationCost)} for setup, ${formatMoney(f.trainingCost ?? 0)} for training, ${formatMoney(t.monthlyCost)} per month and ${formatMoney(t.costPerCase)} per handled case.`,
    `At ${formatMoney(o.hourlyCost)} per hour, ${formatPercent(o.savingsRealization)} of released time counts as savings. Verify avoided hiring or overtime.`,
    ...(f.learning ? ['Workload and case mix stay constant while the initial slowdown changes over the learning period.'] : []),
    ...(run.modelVersion < 2 && t.sideEffects?.some((e) => e.kind === 'slower_work' && e.learningDays > 0) ? ['Earlier calculation repeated the learning period. Rerun before deciding.'] : []),
    ...(aiNotice ? [aiNotice] : []),
    ...whatWouldChange(run),
  ].join('\n');
}

export function DecisionBrief({ run }: { run: SimulationRunView }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [message, setMessage] = useState('');
  const text = decisionBrief(run);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('Brief copied.');
    } catch {
      field.current?.focus();
      field.current?.select();
      setMessage('The brief is selected. Use your device’s Copy command.');
    }
  };
  return (
    <Card title="Decision brief" subtitle="Review before you share. Copy the text into a Jira work item or Confluence page. Plaudit does not post it.">
      <textarea ref={field} className="decision-brief" aria-label="Decision brief text" readOnly value={text} rows={17} />
      <div className="actions">
        <Button appearance="primary" onClick={() => void copy()}>Copy brief</Button>
        <span role="status">{message}</span>
      </div>
    </Card>
  );
}
