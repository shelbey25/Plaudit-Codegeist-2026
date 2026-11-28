import type { NamedCount, ObservationSnapshot, WeeklyFlow } from '../../shared/schemas/api';
import type { CaseBundle, StateRef } from '../../shared/schemas/workflow';
import { buildTimeline, completionTime, isOpenAt, type Timeline } from './caseTimeline';
import { summarizeActivity } from './activity';
import { assessQuality } from './dataQuality';
import type { ImportJob } from './importJob';
import { summarize } from './statistics';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/**
 * Describes what happened inside a window. Pure: same inputs, same output.
 *
 * A duration is counted in the window where it ended, and includes time before
 * the window if the visit began earlier. Visits still open have no duration.
 */
export function computeObservations(
  bundles: readonly CaseBundle[],
  job: ImportJob,
  generatedAt: string,
): ObservationSnapshot {
  return summarizeObserved(selectObserved(bundles, job), job, generatedAt);
}

export interface ObservedCase {
  bundle: CaseBundle;
  timeline: Timeline;
}

/** Cases that were part of operations during the window, replayed to its end. */
export function selectObserved(bundles: readonly CaseBundle[], job: ImportJob): ObservedCase[] {
  const from = Date.parse(job.window.from);
  const to = Date.parse(job.window.to);
  const inWindow = (at: number) => at >= from && at <= to;
  const observed: ObservedCase[] = [];
  for (const bundle of bundles) {
    const timeline = buildTimeline(bundle, to);
    if (!timeline) continue;
    // Finished before the window and untouched inside it: not part of these operations.
    const active =
      isOpenAt(timeline, from) ||
      inWindow(timeline.createdAt) ||
      timeline.transitions.some((transition) => inWindow(transition.at));
    if (active) observed.push({ bundle, timeline });
  }
  return observed;
}

export function summarizeObserved(observed: readonly ObservedCase[], job: ImportJob, generatedAt: string): ObservationSnapshot {
  const from = Date.parse(job.window.from);
  const to = Date.parse(job.window.to);
  const inWindow = (at: number) => at >= from && at <= to;

  const states = new Map<string, {
    state: StateRef;
    cases: Set<string>;
    visits: number;
    completed: number;
    ongoing: number;
    reentries: number;
    seconds: number[];
  }>();
  const transitions = new Map<string, {
    from: StateRef;
    to: StateRef;
    count: number;
    cases: Set<string>;
    seconds: number[];
  }>();
  const exits = new Map<string, number>();
  const actors = new Set<string>();
  const activeDays = new Set<number>();
  const cycleSeconds: number[] = [];
  const cycleByPriority = new Map<string, number[]>();
  const completions: number[] = [];
  const reliableVisitSeconds: number[] = [];
  let unreliableVisits = 0;
  let casesCreated = 0;
  let casesReopened = 0;
  let casesWithoutTransitions = 0;
  let openAtWindowEnd = 0;
  let eventCount = 0;
  let transitionCount = 0;
  let assignmentChanges = 0;
  let earliest: number | null = null;
  let latest: number | null = null;

  for (const { bundle, timeline } of observed) {
    const caseId = bundle.case.caseId;
    if (inWindow(timeline.createdAt)) casesCreated += 1;
    if (timeline.transitions.length === 0) casesWithoutTransitions += 1;
    if (isOpenAt(timeline, to)) openAtWindowEnd += 1;

    for (const event of bundle.events) {
      const at = Date.parse(event.timestamp);
      if (!inWindow(at)) continue;
      eventCount += 1;
      earliest = earliest === null ? at : Math.min(earliest, at);
      latest = latest === null ? at : Math.max(latest, at);
      activeDays.add(Math.floor(at / DAY_MS));
      if (event.eventType === 'assignment.changed') assignmentChanges += 1;
      if (event.actorId && event.actorType !== 'automation') actors.add(event.actorId);
    }

    const finishedAt = completionTime(timeline);
    if (finishedAt !== null && inWindow(finishedAt)) {
      completions.push(finishedAt);
      if (finishedAt >= timeline.createdAt) {
        const seconds = (finishedAt - timeline.createdAt) / 1000;
        cycleSeconds.push(seconds);
        const priority = bundle.case.priority?.name ?? 'Not set';
        const times = cycleByPriority.get(priority);
        if (times) times.push(seconds);
        else cycleByPriority.set(priority, [seconds]);
      }
    }

    let reopened = false;
    for (const transition of timeline.transitions) {
      if (!inWindow(transition.at)) continue;
      transitionCount += 1;
      if (transition.from.category === 'done' && transition.to.category !== 'done') reopened = true;
      const key = `${transition.from.id}>${transition.to.id}`;
      const entry = transitions.get(key) ?? {
        from: transition.from,
        to: transition.to,
        count: 0,
        cases: new Set<string>(),
        seconds: [],
      };
      entry.count += 1;
      entry.cases.add(caseId);
      if (transition.elapsedInOriginMs !== null) entry.seconds.push(transition.elapsedInOriginMs / 1000);
      transitions.set(key, entry);
      exits.set(transition.from.id, (exits.get(transition.from.id) ?? 0) + 1);
    }
    if (reopened) casesReopened += 1;

    const visitedBefore = new Set<string>();
    for (const visit of timeline.visits) {
      const isReentry = visitedBefore.has(visit.state.id);
      visitedBefore.add(visit.state.id);
      const overlaps = visit.enteredAt <= to && (visit.exitedAt === null || visit.exitedAt >= from);
      if (!overlaps) continue;
      const entry = states.get(visit.state.id) ?? {
        state: visit.state,
        cases: new Set<string>(),
        visits: 0,
        completed: 0,
        ongoing: 0,
        reentries: 0,
        seconds: [],
      };
      entry.cases.add(caseId);
      entry.visits += 1;
      if (isReentry && inWindow(visit.enteredAt)) entry.reentries += 1;
      if (visit.exitedAt === null) {
        entry.ongoing += 1;
      } else {
        entry.completed += 1;
        if (visit.durationReliable) {
          const seconds = (visit.exitedAt - visit.enteredAt) / 1000;
          entry.seconds.push(seconds);
          reliableVisitSeconds.push(seconds);
        } else {
          unreliableVisits += 1;
        }
      }
      states.set(visit.state.id, entry);
    }
  }

  const observedBundles = observed.map((o) => o.bundle);
  return {
    schemaVersion: 1,
    projectId: job.projectId,
    projectKey: job.projectKey,
    projectName: job.projectName,
    sourceSystem: observedBundles[0]?.case.sourceSystem ?? 'jira',
    ...(job.source === 'sample' ? { sample: true } : {}),
    importJobId: job.id,
    generatedAt,
    window: job.window,
    totals: {
      cases: observed.length,
      casesCreated,
      casesCompleted: completions.length,
      casesReopened,
      openAtWindowEnd,
      events: eventCount,
      transitions: transitionCount,
      assignmentChanges,
      distinctActors: actors.size,
    },
    coverage: {
      earliestEvent: earliest === null ? null : new Date(earliest).toISOString(),
      latestEvent: latest === null ? null : new Date(latest).toISOString(),
      // Calendar days the window touches, so activeDays can never exceed it.
      windowDays: Math.floor(to / DAY_MS) - Math.floor(from / DAY_MS) + 1,
      activeDays: activeDays.size,
    },
    cycleTimeSeconds: summarize(cycleSeconds),
    states: [...states.values()]
      .map((s) => ({
        state: s.state,
        caseVolume: s.cases.size,
        visits: s.visits,
        completedVisits: s.completed,
        ongoingVisits: s.ongoing,
        reentries: s.reentries,
        elapsedSeconds: summarize(s.seconds),
      }))
      .sort((a, b) => b.caseVolume - a.caseVolume || a.state.name.localeCompare(b.state.name)),
    transitions: [...transitions.values()]
      .map((t) => ({
        from: t.from,
        to: t.to,
        count: t.count,
        cases: t.cases.size,
        shareOfOutgoing: t.count / exits.get(t.from.id)!,
        elapsedSeconds: summarize(t.seconds),
      }))
      .sort((a, b) => b.count - a.count || a.from.name.localeCompare(b.from.name)),
    weekly: weeklyFlow(observed.map((o) => o.timeline), completions, from, to),
    caseTypes: countBy(observedBundles.map((b) => b.case.caseType?.name ?? 'Not set')),
    priorities: countBy(observedBundles.map((b) => b.case.priority?.name ?? 'Not set')),
    priorityTimes: [...cycleByPriority]
      .map(([name, seconds]) => ({ name, finished: seconds.length, cycleTimeSeconds: summarize(seconds) }))
      .sort((a, b) => b.finished - a.finished || a.name.localeCompare(b.name)),
    quality: assessQuality({
      bundles: observedBundles,
      job,
      windowFrom: from,
      windowTo: to,
      earliestEvent: earliest,
      observedCases: observed.length,
      completedCases: completions.length,
      openAtWindowEnd,
      casesWithoutTransitions,
      reliableVisitSeconds,
      unreliableVisits,
    }),
    activity: summarizeActivity(observed, job),
  };
}

function weeklyFlow(timelines: readonly Timeline[], completions: readonly number[], from: number, to: number): WeeklyFlow[] {
  const weeks: WeeklyFlow[] = [];
  for (let start = mondayOf(from); start <= to; start += WEEK_MS) {
    const end = start + WEEK_MS;
    const lower = Math.max(start, from);
    const within = (at: number) => at >= lower && at < end && at <= to;
    weeks.push({
      weekStart: new Date(start).toISOString(),
      arrivals: timelines.filter((t) => within(t.createdAt)).length,
      completions: completions.filter(within).length,
      openAtEnd: timelines.filter((t) => isOpenAt(t, Math.min(end - 1, to))).length,
      partial: start < from || end - 1 > to,
    });
  }
  return weeks;
}

/** Midnight UTC on the Monday of the week containing `at`. */
export function mondayOf(at: number): number {
  const day = Math.floor(at / DAY_MS);
  // 1 January 1970 was a Thursday, three days after a Monday.
  return (day - ((day + 3) % 7)) * DAY_MS;
}

function countBy(names: readonly string[]): NamedCount[] {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
