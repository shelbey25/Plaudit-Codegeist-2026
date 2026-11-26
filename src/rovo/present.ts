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

/** On every answer drawn from sample history. */
export const SAMPLE_NOTE =
  'SAMPLE HISTORY: these figures come from an invented client services desk that Plaudit generated so the app can be tried. They do not describe this project. Say so before giving any figure.';

export interface AgentEnvelope {
  /** Present only for sample history. */
  historySource?: string;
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
    ...(snapshot.sample ? { historySource: SAMPLE_NOTE } : {}),
    project: `${plain(snapshot.projectName)} (${plain(snapshot.projectKey)})`,
    scope: group ? `Only tasks with the ${KIND[group.kind]} "${plain(group.name)}"` : 'All tasks in the project',
    period: `${snapshot.window.from.slice(0, 10)} to ${snapshot.window.to.slice(0, 10)}`,
    lastSynchronized: snapshot.generatedAt,
    dataWarnings: snapshot.quality.warnings
      .filter((warning) => warning.severity !== 'info')
      .map((warning) => `${warning.severity}: ${warning.message}${affected(warning.affected, warning.total)}`),
    rules: [ELAPSED_NOTE, NO_SIMULATION_NOTE],
  };
}

const KIND = { tag: 'tag', type: 'work type', component: 'component', request_type: 'request type' } as const;

/** Logged work, conversations, links, endings, and service targets, where the project has them. */
export function activityView(snapshot: ObservationSnapshot) {
  const a = snapshot.activity;
  if (!a) return 'Not imported. Import again to include logged work, comments, links, and service targets.';
  const share = (n: number) => (a.cases > 0 ? formatPercent(n / a.cases) : 'Unknown');
  return {
    coversIssuesCreatedInPeriod: formatCount(a.cases),
    loggedWork: a.available.work
      ? {
          issuesWithLoggedWork: `${formatCount(a.work.casesWithWork)} (${share(a.work.casesWithWork)})`,
          hoursLogged: formatCount(Math.round(a.work.hours)),
          loggedHoursPerFinishedIssue: a.work.hoursPerCase ? `median ${formatDuration(a.work.hoursPerCase.median * 3600)}` : 'Unknown',
          byStatus: a.work.byState.slice(0, 8).map((s) => ({ status: plain(s.state.name), hours: formatCount(Math.round(s.hours)), minutesPerVisit: s.minutesPerVisit === null ? 'Unknown' : String(Math.round(s.minutesPerVisit)) })),
        }
      : 'No logged work found',
    conversation: a.available.conversation
      ? {
          commentsPerIssue: a.conversation.messagesPerCase ? `median ${a.conversation.messagesPerCase.median}, mean ${Math.round(a.conversation.messagesPerCase.mean * 10) / 10}` : 'Unknown',
          issuesWhereTheRequesterReplied: `${formatCount(a.conversation.casesWithRequesterReply)} (${share(a.conversation.casesWithRequesterReply)})`,
          timeToFirstResponse: distribution(a.conversation.firstResponseSeconds),
          internalComments: a.conversation.hiddenFromRequester === null ? 'Not recorded' : formatCount(a.conversation.hiddenFromRequester),
        }
      : 'No comments found',
    links: a.available.links ? a.links.map((l) => ({ link: plain(l.name), issues: formatCount(l.count) })) : 'No links found',
    howIssuesEnded: a.resolutions.map((r) => ({ resolution: plain(r.name), issues: formatCount(r.count) })),
    serviceTargets: a.serviceTargets.map((t) => ({
      name: plain(t.name),
      met: t.met === null ? 'None completed' : formatPercent(t.met),
      completed: formatCount(t.completed),
      stillRunning: formatCount(t.running),
      goal: t.goalSeconds === null ? 'Unknown' : formatDuration(t.goalSeconds),
    })),
    ...(a.truncatedCases > 0 ? { note: `${formatCount(a.truncatedCases)} issues had more worklogs or comments than were read, so those counts are lower bounds.` } : {}),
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
    workAndConversation: activityView(snapshot),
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
