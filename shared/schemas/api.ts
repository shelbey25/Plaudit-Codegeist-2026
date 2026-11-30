/**
 * Types crossing the boundary between the Custom UI and the Forge resolvers.
 * Types only, so the frontend bundle does not pull in validation code.
 */
import type { StateCategory, StateRef } from './workflow';

export type ErrorCode =
  | 'INVALID_INPUT'
  | 'PROJECT_ACCESS_DENIED'
  | 'PROJECT_ADMIN_REQUIRED'
  | 'APP_LACKS_PROJECT_ACCESS'
  | 'IMPORT_ALREADY_RUNNING'
  | 'NOT_FOUND'
  | 'JIRA_RATE_LIMITED'
  | 'JIRA_UNAVAILABLE'
  | 'JIRA_RESPONSE_INVALID'
  | 'AI_UNAVAILABLE'
  | 'INTERNAL';

export interface ApiError {
  code: ErrorCode;
  message: string;
  details?: Record<string, string | number | boolean | null>;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

export interface ProjectSummary {
  id: string;
  key: string;
  name: string;
  typeKey: string;
}

export interface ProjectPermissions {
  canView: boolean;
  canAdminister: boolean;
}

export interface TimeWindow {
  /** Inclusive, ISO 8601 UTC. */
  from: string;
  /** Inclusive, ISO 8601 UTC. */
  to: string;
}

export type ImportStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type ImportPhase = 'queued' | 'fetching' | 'analyzing' | 'done';

export interface ImportProgress {
  jobId: string;
  projectId: string;
  status: ImportStatus;
  phase: ImportPhase;
  window: TimeWindow;
  /** Issues the requesting user could see when the import started. Approximate. */
  expectedCases: number | null;
  importedCases: number;
  importedEvents: number;
  skippedCases: number;
  truncated: boolean;
  startedAt: string;
  heartbeatAt: string;
  completedAt: string | null;
  /** Set while the import is paused by a Jira rate limit. */
  waitingUntil: string | null;
  error: ApiError | null;
  /** True when no progress has been recorded for long enough to allow a restart. */
  stalled: boolean;
  /** Sample history Plaudit generated, not the project's Jira history. */
  sample?: boolean;
}

export interface DistributionSummary {
  n: number;
  mean: number;
  median: number;
  p90: number;
  min: number;
  max: number;
}

export interface StateObservation {
  state: StateRef;
  /** Cases with at least one visit to this state that overlaps the window. */
  caseVolume: number;
  visits: number;
  /** Visits that ended inside the window. Only these have a known duration. */
  completedVisits: number;
  /** Visits still open at the end of the window. */
  ongoingVisits: number;
  /** Returns to this state by a case that had already been in it. */
  reentries: number;
  /** Elapsed calendar time in seconds. Not labor time. */
  elapsedSeconds: DistributionSummary | null;
}

export interface TransitionObservation {
  from: StateRef;
  to: StateRef;
  count: number;
  cases: number;
  /** Share of all observed exits from the origin state. */
  shareOfOutgoing: number;
  /** Elapsed time in the origin state before this transition, in seconds. */
  elapsedSeconds: DistributionSummary | null;
}

export interface WeeklyFlow {
  weekStart: string;
  arrivals: number;
  completions: number;
  openAtEnd: number;
  /** The window covers only part of this week. */
  partial: boolean;
}

export type QualitySeverity = 'info' | 'warning' | 'critical';

export interface QualityWarning {
  code: string;
  severity: QualitySeverity;
  message: string;
  affected: number | null;
  total: number | null;
}

export interface MissingField {
  field: string;
  missing: number;
  total: number;
}

export interface NamedCount {
  name: string;
  count: number;
}

export interface ObservationSnapshot {
  schemaVersion: 1;
  projectId: string;
  projectKey: string;
  projectName: string;
  sourceSystem: string;
  importJobId: string;
  generatedAt: string;
  window: TimeWindow;
  totals: {
    cases: number;
    casesCreated: number;
    casesCompleted: number;
    casesReopened: number;
    openAtWindowEnd: number;
    events: number;
    transitions: number;
    assignmentChanges: number;
    distinctActors: number;
  };
  coverage: {
    earliestEvent: string | null;
    latestEvent: string | null;
    /** UTC calendar days the window touches. */
    windowDays: number;
    /** Of those, days with at least one observed event. */
    activeDays: number;
  };
  /** Creation to final completion, for cases completed inside the window. */
  cycleTimeSeconds: DistributionSummary | null;
  states: StateObservation[];
  transitions: TransitionObservation[];
  weekly: WeeklyFlow[];
  caseTypes: NamedCount[];
  priorities: NamedCount[];
  /**
   * Creation to completion for tasks finished in the window, by priority, most finished first.
   * Absent on imports made before it existed.
   */
  priorityTimes?: { name: string; finished: number; cycleTimeSeconds: DistributionSummary | null }[];
  quality: {
    warnings: QualityWarning[];
    missing: MissingField[];
  };
  /** Work, conversations, links, and service targets. Absent on snapshots made before they were imported. */
  activity?: ActivitySummary;
  /** Sample history Plaudit generated, not the project's Jira history. */
  sample?: boolean;
  /** Whether this history can be simulated. On the whole project's snapshot only, from imports made since it existed. */
  readiness?: SimulationReadiness;
}

/** Whether imported history has enough measured steps to simulate, and the counts behind that. */
export interface SimulationReadiness {
  ready: boolean;
  /** Visits to open statuses that began and ended inside the period, so their length is known. Each times one step. */
  measuredVisits: number;
  /** The fewest measured visits simulation needs. */
  needed: number;
  /** Status changes inside the period. Null for models made before they were counted. */
  statusChanges: number | null;
  /** Issues created inside the period. Null for models made before they were counted. */
  casesCreated: number | null;
}

/** Logged work attributed to the status the case was in when the work started. */
export interface LoggedWorkByState {
  state: NamedState;
  hours: number;
  /** Visits to this status, by cases that log work, in which some work was logged. */
  visitsWithWork: number;
  /** Visits to this status by cases that log work. */
  visits: number;
  /** Logged minutes per visit, over visits by cases that log work. */
  minutesPerVisit: number | null;
}

export interface ServiceTargetSummary {
  name: string;
  completed: number;
  breached: number;
  /** Share of completed cycles that met the goal. Null when none completed. */
  met: number | null;
  /** Still running at the time of import. */
  running: number;
  elapsedSeconds: DistributionSummary | null;
  /** Median goal of completed cycles. */
  goalSeconds: number | null;
}

/**
 * Covers cases created in the window, so every figure describes the same
 * group of cases. Logged work by status counts only work started in the window.
 */
export interface ActivitySummary {
  cases: number;
  available: { work: boolean; conversation: boolean; links: boolean; serviceTargets: boolean; requestTypes: boolean; components: boolean; resolutions: boolean };
  work: {
    casesWithWork: number;
    hours: number;
    /** Logged hours per finished case that logged any. */
    hoursPerCase: DistributionSummary | null;
    byState: LoggedWorkByState[];
  };
  conversation: {
    messages: number;
    casesWithMessages: number;
    messagesPerCase: DistributionSummary | null;
    requesterMessages: number;
    casesWithRequesterReply: number;
    /** From creation to the first message by someone other than the requester or an automation. */
    firstResponseSeconds: DistributionSummary | null;
    /** Messages the requester could not see. Null when the source does not say. */
    hiddenFromRequester: number | null;
  };
  casesWithLinks: number;
  links: NamedCount[];
  resolutions: NamedCount[];
  components: NamedCount[];
  requestTypes: NamedCount[];
  serviceTargets: ServiceTargetSummary[];
  /** Cases with more worklogs or comments than were read, so their counts are lower bounds. */
  truncatedCases: number;
}

export interface RecentTransition {
  eventId: string;
  caseKey: string;
  from: { name: string; category: StateCategory } | null;
  to: { name: string; category: StateCategory } | null;
  timestamp: string;
  actorType: string;
}

export type GroupKind = 'tag' | 'type' | 'component' | 'request_type';

/** A set of cases that can be viewed on its own. */
export interface GroupSummary {
  id: string;
  kind: GroupKind;
  name: string;
  cases: number;
}

export interface GroupIndex {
  importJobId: string;
  groups: GroupSummary[];
  /** Less common groups left out by the limit. */
  omitted: number;
}

export interface NamedState {
  name: string;
  category: StateCategory;
}

/** One route that completed cases took, from creation to done. */
export interface PathVariant {
  path: NamedState[];
  cases: number;
  /** Share of completed cases in the group. */
  share: number;
  cycleTimeSeconds: DistributionSummary | null;
}

export interface PathSummary {
  completedCases: number;
  distinctPaths: number;
  /** Most common first. The first is the usual route that detours are measured against. */
  variants: PathVariant[];
  /**
   * What slows work down: detours from the usual route taken by at least MIN_DETOUR_CASES
   * finished tasks, costliest first. Absent on imports made before it existed.
   */
  detours?: Detour[];
  /** Detours taken by fewer tasks than that, left out. */
  rareDetours?: number;
}

/**
 * A way a finished task's route differed from the usual route. A task can take
 * several, so the groups overlap.
 */
export interface Detour {
  /**
   * extra: went through a status the usual route does not visit.
   * again: went through a status a second time with only usual steps in between,
   * such as being sent back to a check, or reopened after done.
   */
  kind: 'extra' | 'again';
  state: NamedState;
  cases: number;
  /** Of finished tasks. */
  share: number;
  /** Creation to done, for the tasks that took it. */
  cycleTimeSeconds: DistributionSummary | null;
  /** Their median over the usual route's median, or null when either is unknown. */
  timesUsual: number | null;
}

export interface GroupDetail {
  group: GroupSummary;
  snapshot: ObservationSnapshot;
}

export interface LifecycleStep {
  state: NamedState;
  /** Null when the time is unknown, or the step is the final one. */
  seconds: number | null;
  ongoing: boolean;
}

export interface CaseLifecycle {
  caseKey: string;
  caseType: string | null;
  tags: string[];
  createdAt: string;
  completedAt: string | null;
  /** Creation to completion, or to the end of the window while still open. */
  totalSeconds: number | null;
  reopened: boolean;
  /** False when the recorded history contradicts itself. */
  reliable: boolean;
  steps: LifecycleStep[];
}

export interface LifecyclePage {
  items: CaseLifecycle[];
  nextOffset: number | null;
  total: number;
  /** With the first page only. */
  paths: PathSummary | null;
}

/** One tag, work type, request type, or component, with how its tasks typically move. */
export interface LifecycleGroup {
  id: string;
  name: string;
  /** Tasks in the group that were part of operations in the period. */
  cases: number;
  /** Of those, finished inside the period. */
  completed: number;
  /** Creation to done, for tasks finished in the period. */
  cycleTimeSeconds: DistributionSummary | null;
  reopened: number;
  /** Open statuses by their share of the group's measured open time, largest first. */
  timeByStatus: { state: NamedState; share: number; medianSeconds: number }[];
  /** The route most finished tasks took. */
  commonPath: { path: NamedState[]; share: number; cases: number } | null;
  distinctPaths: number;
  /** The group's costliest detour from its usual route, null when none is common. Absent on imports made before detours. */
  costliestDetour?: Detour | null;
}

export interface LifecycleGroups {
  kind: GroupKind;
  /** Largest first, at most MAX_LIFECYCLE_GROUPS. */
  groups: LifecycleGroup[];
  /** Groups of this kind left out because there are more than shown. */
  omitted: number;
  /** Tasks in no group shown. A task can be in several groups, such as two tags. */
  ungrouped: number;
  total: number;
  /** The most common routes across all tasks, for the card beside the groups. */
  paths: PathSummary | null;
}

/** One group's weekly flow, for comparing groups of one kind week by week. */
export interface WeeklyBreakdownSeries {
  id: string;
  name: string;
  cases: number;
  weekly: WeeklyFlow[];
}

export interface WeeklyBreakdown {
  kind: GroupKind;
  /** Largest first, at most MAX_BREAKDOWN_SERIES. */
  series: WeeklyBreakdownSeries[];
  /**
   * Work items in none of the series, week by week. Null when there are none, or when a work item
   * can be in several groups (tags, components), so no remainder adds up.
   */
  rest: WeeklyFlow[] | null;
  /** Groups of this kind left out because there are more than shown. */
  omitted: number;
}

export interface OverviewResponse {
  project: ProjectSummary;
  permissions: ProjectPermissions;
  importJob: ImportProgress | null;
  snapshot: ObservationSnapshot | null;
  /** Null when the stored import predates tags. */
  groups: GroupIndex | null;
  monitoring: { status: 'historical_only'; message: string };
}

export interface StartImportInput {
  projectId?: string;
  /** Either a number of days back from now, or an explicit range. */
  days?: number;
  from?: string;
  to?: string;
}

/**
 * Context from Atlassian's Teamwork Graph: the teams linked to the project, the
 * goals its recent work contributes to, and engineering work linked to it.
 * Read live as the person viewing, so each person sees only what they may see.
 * People are counted, never named.
 */
export interface OrganizationContext {
  fetchedAt: string;
  /** False when Teamwork Graph could not be queried at all. */
  reachable: boolean;
  teams: {
    name: string;
    members: number | null;
    membersComplete: boolean;
    /** Other Jira projects the team is linked to, besides this one. Null when they could not be read; absent before they were. */
    otherProjects?: { key: string; name: string }[] | null;
    /** More projects than the first page shows. */
    moreProjects?: boolean;
  }[];
  /** Distinct members across linked teams. Null when unknown. */
  people: number | null;
  /** Most recent work items checked for goals and engineering links. */
  sampledWorkItems: number;
  workItemsWithGoals: number;
  goals: { name: string; due: string | null; workItems: number }[];
  workItemsWithPullRequests: number;
  pullRequests: { open: number; merged: number; declined: number; other: number };
  workItemsWithDeployments: number;
  deployments: { total: number; production: number; failed: number };
  notes: string[];
}

/** A link between work items that history shows, summed up. */
export interface RelationSummary {
  workItems: number;
  /** Of work items created in the period. */
  share: number;
  /** Median hours the waiting side waited, or null when unknown. */
  heldHours: number | null;
  /** Links to work Plaudit did not import, such as other projects. */
  outside: number;
}

/**
 * Who does the work and how it connects, from imported history. Counts only: people are told apart by
 * anonymous IDs while counting and never named.
 */
export interface WorkStructure {
  /** People who moved work in the period. */
  people: number;
  /** Groups of people found by the statuses they move work out of, in the simulation's order. Empty before they were read. */
  roles: { id: string; states: string[]; people: number; share: number; shared: boolean }[];
  /** Each open status, in workflow order, with how many people moved work out of it. */
  statuses: { name: string; people: number; moves: number }[];
  /** Assignee changes in the period. */
  reassignments: { total: number; perWorkItem: number };
  /** Null for imports made before relations were read. */
  blocked: RelationSummary | null;
  children: RelationSummary | null;
  /** Null for imports made before links were read. */
  links: { workItems: number; share: number; types: NamedCount[] } | null;
  sample: boolean;
}

export interface OrganizationContextResponse {
  context: OrganizationContext;
  /** Plain sentences relating the context to the observed baseline. */
  insights: string[];
}

