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
  quality: {
    warnings: QualityWarning[];
    missing: MissingField[];
  };
}

export interface RecentTransition {
  eventId: string;
  caseKey: string;
  from: { name: string; category: StateCategory } | null;
  to: { name: string; category: StateCategory } | null;
  timestamp: string;
  actorType: string;
}

export type GroupKind = 'tag' | 'type';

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
  /** Most common first. */
  variants: PathVariant[];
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
