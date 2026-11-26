import type { ActivitySummary, LoggedWorkByState, NamedCount, ServiceTargetSummary } from '../../shared/schemas/api';
import type { StateRef } from '../../shared/schemas/workflow';
import { completionTime, type Visit } from './caseTimeline';
import type { ImportJob } from './importJob';
import type { ObservedCase } from './observations';
import { summarize } from './statistics';

const MAX_NAMES = 12;

/** The visit a moment falls in. Work logged before creation counts toward the first visit. */
export function visitAt(visits: readonly Visit[], at: number): Visit | null {
  if (visits.length === 0) return null;
  let found = visits[0]!;
  for (const visit of visits) {
    if (visit.enteredAt <= at) found = visit;
    else break;
  }
  return found;
}

/** Work, conversations, links, and service targets for cases created in the window. Pure. */
export function summarizeActivity(observed: readonly ObservedCase[], job: ImportJob): ActivitySummary {
  const from = Date.parse(job.window.from);
  const to = Date.parse(job.window.to);
  const inWindow = (at: number) => at >= from && at <= to;
  const cohort = observed.filter(({ timeline }) => inWindow(timeline.createdAt));

  const byState = new Map<string, { state: StateRef; seconds: number; visitsWithWork: number; visits: number }>();
  const stateEntry = (state: StateRef) => {
    let entry = byState.get(state.id);
    if (!entry) byState.set(state.id, (entry = { state, seconds: 0, visitsWithWork: 0, visits: 0 }));
    return entry;
  };
  const counts = { links: new Map<string, number>(), resolutions: new Map<string, number>(), components: new Map<string, number>(), requestTypes: new Map<string, number>() };
  const add = (map: Map<string, number>, name: string) => map.set(name, (map.get(name) ?? 0) + 1);
  const targets = new Map<string, { completed: number; breached: number; running: number; elapsed: number[]; goals: number[] }>();

  let casesWithWork = 0;
  let workSeconds = 0;
  const hoursPerCase: number[] = [];
  let messages = 0;
  let casesWithMessages = 0;
  const messagesPerCase: number[] = [];
  let requesterMessages = 0;
  let casesWithRequesterReply = 0;
  const firstResponse: number[] = [];
  let hidden = 0;
  let visibilityKnown = false;
  let casesWithLinks = 0;
  let truncatedCases = 0;
  const seen = { work: false, conversation: false, links: false, serviceTargets: false, requestTypes: false, components: false, resolutions: false };

  for (const { bundle, timeline } of cohort) {
    const c = bundle.case;
    const work = c.work ?? [];
    const interactions = c.interactions ?? [];
    if (c.entriesTruncated) truncatedCases += 1;

    if (work.length > 0) {
      seen.work = true;
      casesWithWork += 1;
      const total = work.reduce((sum, entry) => sum + entry.seconds, 0);
      workSeconds += total;
      const finishedAt = completionTime(timeline);
      if (finishedAt !== null && inWindow(finishedAt)) hoursPerCase.push(total / 3600);
      // Per status, only cases that log work count, so statuses are not diluted by cases nobody logged.
      const touched = new Set<Visit>();
      for (const entry of work) {
        const at = Date.parse(entry.at);
        if (!inWindow(at)) continue;
        const visit = visitAt(timeline.visits, at);
        if (!visit) continue;
        stateEntry(visit.state).seconds += entry.seconds;
        touched.add(visit);
      }
      for (const visit of timeline.visits) {
        const entry = stateEntry(visit.state);
        entry.visits += 1;
        if (touched.has(visit)) entry.visitsWithWork += 1;
      }
    }

    messagesPerCase.push(interactions.length);
    if (interactions.length > 0) {
      seen.conversation = true;
      casesWithMessages += 1;
      messages += interactions.length;
      const fromRequester = interactions.filter((m) => m.byRequester).length;
      requesterMessages += fromRequester;
      if (fromRequester > 0) casesWithRequesterReply += 1;
      for (const m of interactions) {
        if (m.visibleToRequester === null) continue;
        visibilityKnown = true;
        if (!m.visibleToRequester) hidden += 1;
      }
      const first = interactions.find((m) => !m.byRequester && m.actorType !== 'automation');
      if (first) firstResponse.push(Math.max(0, (Date.parse(first.at) - timeline.createdAt) / 1000));
    }

    const links = c.links ?? [];
    if (links.length > 0) {
      seen.links = true;
      casesWithLinks += 1;
      for (const label of new Set(links.map((l) => l.label))) add(counts.links, label);
    }
    if (c.resolution) {
      seen.resolutions = true;
      add(counts.resolutions, c.resolution);
    }
    for (const component of c.components ?? []) {
      seen.components = true;
      add(counts.components, component);
    }
    if (c.requestType) {
      seen.requestTypes = true;
      add(counts.requestTypes, c.requestType);
    }
    for (const target of c.serviceTargets ?? []) {
      seen.serviceTargets = true;
      let entry = targets.get(target.name);
      if (!entry) targets.set(target.name, (entry = { completed: 0, breached: 0, running: 0, elapsed: [], goals: [] }));
      if (!target.completed) {
        entry.running += 1;
        continue;
      }
      entry.completed += 1;
      if (target.breached === true) entry.breached += 1;
      if (target.elapsedSeconds !== null) entry.elapsed.push(target.elapsedSeconds);
      if (target.goalSeconds !== null) entry.goals.push(target.goalSeconds);
    }
  }

  const named = (map: Map<string, number>): NamedCount[] =>
    [...map]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, MAX_NAMES)
      .map(([name, count]) => ({ name, count }));
  const workByState: LoggedWorkByState[] = [...byState.values()]
    .filter((s) => s.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds)
    .map((s) => ({
      state: { name: s.state.name, category: s.state.category },
      hours: s.seconds / 3600,
      visitsWithWork: s.visitsWithWork,
      visits: s.visits,
      minutesPerVisit: s.visits > 0 ? s.seconds / 60 / s.visits : null,
    }));
  const serviceTargets: ServiceTargetSummary[] = [...targets]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, t]) => ({
      name,
      completed: t.completed,
      breached: t.breached,
      met: t.completed > 0 ? (t.completed - t.breached) / t.completed : null,
      running: t.running,
      elapsedSeconds: summarize(t.elapsed),
      goalSeconds: summarize(t.goals)?.median ?? null,
    }));

  return {
    cases: cohort.length,
    available: seen,
    work: { casesWithWork, hours: workSeconds / 3600, hoursPerCase: summarize(hoursPerCase), byState: workByState },
    conversation: {
      messages,
      casesWithMessages,
      messagesPerCase: seen.conversation ? summarize(messagesPerCase) : null,
      requesterMessages,
      casesWithRequesterReply,
      firstResponseSeconds: summarize(firstResponse),
      hiddenFromRequester: visibilityKnown ? hidden : null,
    },
    casesWithLinks,
    links: named(counts.links),
    resolutions: named(counts.resolutions),
    components: named(counts.components),
    requestTypes: named(counts.requestTypes),
    serviceTargets,
    truncatedCases,
  };
}
