import { formatDuration, formatPercent } from '../../shared/format';
import type { ObservationSnapshot } from '../../shared/schemas/api';
import type { TechnologyDraft } from '../../shared/schemas/simulation';
import { describeEffect } from '../simulation/analysis';
import type { WorkflowModel } from '../simulation/model';
import { activityView, plain } from './present';

export const WALKTHROUGH_RULE =
  'Walk through these steps in order. At each, say what the proposed technology changes and what new work it could add: a harder tool to learn, checking its output, fixing its mistakes, complaints, follow-up questions, or training. Propose each new time cost with a figure and a one-line reason, and say these are estimates. Save each one with add-time-cost. Never say what the technology will achieve; only a simulation run can show that.';

/** Most likely order: breadth first from where cases start, following routes taken by at least 5% of cases. */
export function stepOrder(model: WorkflowModel): number[] {
  const order: number[] = [];
  const seen = new Set<number>();
  let frontier = [...model.entry].sort((a, b) => b.p - a.p).map((e) => e.state);
  while (frontier.length > 0) {
    const next: number[] = [];
    for (const i of frontier) {
      if (seen.has(i)) continue;
      seen.add(i);
      order.push(i);
      const s = model.states[i]!;
      if (s.category === 'done') continue;
      for (const edge of [...s.next].sort((a, b) => b.p - a.p)) if (edge.p >= 0.05 && !seen.has(edge.to)) next.push(edge.to);
    }
    frontier = next;
  }
  const rest = model.states.map((_, i) => i).filter((i) => !seen.has(i)).sort((a, b) => model.states[b]!.visitsPerDay - model.states[a]!.visitsPerDay);
  return [...order, ...rest];
}

/** The workflow as steps a person or agent can walk through, with the evidence for each. */
export function walkthroughView(model: WorkflowModel, snapshot: ObservationSnapshot | null, draft: TechnologyDraft | undefined) {
  const arrivals = model.arrivalsPerDay;
  const steps = stepOrder(model)
    .map((i) => model.states[i]!)
    .filter((s) => s.category !== 'done')
    .map((s, n) => {
      const minutes = model.defaults.workMinutes[s.id] ?? 0;
      const source = model.defaults.workSourceByState?.[s.id] ?? model.defaults.workSource;
      return {
        step: n + 1,
        activity: plain(s.name),
        casesReachingIt: arrivals > 0 ? formatPercent(Math.min(1, s.visitsPerDay / arrivals)) : 'Unknown',
        visitsPerDay: String(Math.round(s.visitsPerDay * 10) / 10),
        medianStay: s.quantiles ? formatDuration(s.quantiles[50]!) : 'Unknown',
        handsOnMinutesPerVisit: `${minutes} (${source === 'measured' ? 'measured from logged work' : 'assumed'})`,
        goesNextTo: s.next
          .filter((edge) => edge.p >= 0.05)
          .sort((a, b) => b.p - a.p)
          .slice(0, 4)
          .map((edge) => `${plain(model.states[edge.to]!.name)} ${formatPercent(edge.p)}`),
        ...(draft?.technology.targetStateId === s.id ? { proposedTechnologyActsHere: true } : {}),
      };
    });
  const technology = draft
    ? {
        draft: plain(draft.technology.name),
        actsOn: plain(model.states.find((s) => s.id === draft.technology.targetStateId)?.name ?? 'Unknown'),
        mode: draft.technology.mode.replace('_', ' '),
        handles: formatPercent(draft.technology.adoptionRate),
        getsRight: formatPercent(draft.technology.successRate),
        newTimeCostsSoFar: (draft.technology.sideEffects ?? []).map((e) => `${plain(e.label)}: ${describeEffect(e, model, model.defaults.peopleAvailable)}`),
      }
    : 'No draft yet. Draft the technology first with draft-technology-profile, then walk through it.';
  return {
    period: `${model.window.from.slice(0, 10)} to ${model.window.to.slice(0, 10)}`,
    newCasesPerDay: String(Math.round(arrivals * 10) / 10),
    people: `${model.defaults.peopleAvailable} at any moment (assumed)`,
    steps,
    technology,
    evidence: snapshot ? activityView(snapshot) : 'No observations stored.',
    kindsOfNewTimeCost: {
      slower_work: 'People work more slowly at one activity, or every activity, until they learn the new tool. percent = extra hands-on time at first; otherFigures: lastingPercent, learningDays.',
      new_step: 'A new piece of work after an activity for some cases, such as handling a complaint. percent = share of cases; minutes = hands-on time; appliesTo = handled, failed, or all; otherFigures: waitHours.',
      training: 'One-off training. Pass hoursPerPerson in otherFigures. Include trainees only if the user gave the training headcount across shifts.',
    },
  };
}
