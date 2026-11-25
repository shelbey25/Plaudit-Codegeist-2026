import { formatCount, formatDuration, formatPercent } from '../../shared/format';
import type { DistributionSummary, GroupSummary, ObservationSnapshot } from '../../shared/schemas/api';

/**
 * Turns a stored snapshot into what the agent may say. Figures are formatted
 * here, so the language model never converts or calculates them. Aggregates
 * only: no issue keys and no people.
 */
export const ELAPSED_NOTE =
  'Durations are elapsed calendar time, including nights, weekends, and waiting. They are not labor time.';
export const NO_SIMULATION_NOTE =
  'These are observations only. They do not show the effect of any change. For that, use saved simulation results, and never estimate savings, return on investment, or required accuracy yourself.';

export interface AgentEnvelope {
  project: string;
  /** Which tasks the figures cover. */
  scope: string;
  period: string;
  lastSynchronized: string;
  dataWarnings: string[];
  rules: string[];
}

export function envelope(snapshot: ObservationSnapshot, group: GroupSummary | null): AgentEnvelope {
  return {
    project: `${plain(snapshot.projectName)} (${plain(snapshot.projectKey)})`,
    scope: group ? `Only tasks with the ${group.kind === 'tag' ? 'tag' : 'work type'} "${plain(group.name)}"` : 'All tasks in the project',
    period: `${snapshot.window.from.slice(0, 10)} to ${snapshot.window.to.slice(0, 10)}`,
    lastSynchronized: snapshot.generatedAt,
    dataWarnings: snapshot.quality.warnings
      .filter((warning) => warning.severity !== 'info')
      .map((warning) => `${warning.severity}: ${warning.message}${affected(warning.affected, warning.total)}`),
    rules: [ELAPSED_NOTE, NO_SIMULATION_NOTE],
  };
}

export function summaryView(snapshot: ObservationSnapshot) {
  const t = snapshot.totals;
  return {
    issuesObserved: formatCount(t.cases),
    created: formatCount(t.casesCreated),
    completed: formatCount(t.casesCompleted),
    openAtEnd: formatCount(t.openAtWindowEnd),
    reopened: formatCount(t.casesReopened),
    statusTransitions: formatCount(t.transitions),
    reassignments: formatCount(t.assignmentChanges),
    daysWithActivity: `${snapshot.coverage.activeDays} of ${snapshot.coverage.windowDays}`,
    cycleTimeOfCompletedIssues: distribution(snapshot.cycleTimeSeconds),
    issueTypes: snapshot.caseTypes.slice(0, 10).map((c) => ({ name: plain(c.name), issues: formatCount(c.count) })),
  };
}

export function timeByStatusView(snapshot: ObservationSnapshot) {
  const measured = snapshot.states.flatMap((s) =>
    s.elapsedSeconds && s.state.category !== 'done'
      ? [{ ...s, total: s.elapsedSeconds.n * s.elapsedSeconds.mean, elapsed: s.elapsedSeconds }]
      : [],
  );
  const allTime = measured.reduce((sum, s) => sum + s.total, 0);
  return {
    meaning:
      'Statuses ordered by their share of all measured open time. A large share shows where time accumulates. It does not prove the cause.',
    statuses: measured
      .sort((a, b) => b.total - a.total || a.state.name.localeCompare(b.state.name))
      .map((s) => ({
        status: plain(s.state.name),
        shareOfMeasuredOpenTime: allTime > 0 ? formatPercent(s.total / allTime) : 'Unknown',
        elapsedPerVisit: distribution(s.elapsed),
        issuesThatVisited: formatCount(s.caseVolume),
        issuesStillThere: formatCount(s.ongoingVisits),
        returnsToThisStatus: formatCount(s.reentries),
      })),
  };
}

export const MAX_TRANSITIONS = 20;

export function transitionsView(snapshot: ObservationSnapshot, fromStatus: string | undefined) {
  const wanted = fromStatus?.trim().toLowerCase();
  const matching = snapshot.transitions.filter((t) => !wanted || t.from.name.toLowerCase() === wanted);
  return {
    ...(wanted && matching.length === 0
      ? { note: 'No transitions out of that status were observed.', knownStatuses: snapshot.states.map((s) => plain(s.state.name)) }
      : {}),
    totalMatching: matching.length,
    transitions: matching.slice(0, MAX_TRANSITIONS).map((t) => ({
      from: plain(t.from.name),
      to: plain(t.to.name),
      count: formatCount(t.count),
      shareOfExitsFromOrigin: formatPercent(t.shareOfOutgoing),
      issues: formatCount(t.cases),
      elapsedInOriginBefore: distribution(t.elapsedSeconds),
    })),
  };
}

export function weeklyFlowView(snapshot: ObservationSnapshot) {
  const whole = snapshot.weekly.filter((week) => !week.partial);
  const [first, last] = [whole[0], whole[whole.length - 1]];
  return {
    note: 'Weeks start Monday UTC. Partial weeks cover only part of seven days and must not be compared with full weeks.',
    backlogAcrossFullWeeks:
      first && last && first !== last
        ? `${formatCount(first.openAtEnd)} open at the end of the first full week, ${formatCount(last.openAtEnd)} at the end of the last`
        : 'Fewer than two full weeks, so no trend is available',
    weeks: snapshot.weekly.map((week) => ({
      weekOf: week.weekStart.slice(0, 10),
      created: formatCount(week.arrivals),
      completed: formatCount(week.completions),
      openAtEnd: formatCount(week.openAtEnd),
      coverage: week.partial ? 'partial' : 'full',
    })),
  };
}

function distribution(d: DistributionSummary | null) {
  if (!d) return 'Unknown: no completed observations';
  return {
    sampleSize: formatCount(d.n),
    median: formatDuration(d.median),
    p90: formatDuration(d.p90),
    mean: formatDuration(d.mean),
  };
}

function affected(count: number | null, total: number | null): string {
  if (count === null) return '';
  return total === null ? ` (${formatCount(count)})` : ` (${formatCount(count)} of ${formatCount(total)})`;
}

/**
 * Names come from Jira configuration and reach a language model, so they are
 * flattened to one short line. The prompt also says to treat them as data.
 */
export function plain(name: string): string {
  const flat = name.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim();
  return flat.length > 80 ? `${flat.slice(0, 79)}...` : flat;
}
