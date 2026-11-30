import type { ServiceFieldIds } from '../integrations/jira/client';
import type { ApiError, ImportPhase, ImportProgress, ImportStatus, TimeWindow } from '../../shared/schemas/api';
import type { StateRef } from '../../shared/schemas/workflow';

export interface ImportJob {
  id: string;
  projectId: string;
  projectKey: string;
  projectName: string;
  status: ImportStatus;
  phase: ImportPhase;
  window: TimeWindow;
  expectedCases: number | null;
  importedCases: number;
  importedEvents: number;
  skippedCases: number;
  droppedChanges: number;
  truncated: boolean;
  /** Last step that finished. Steps are numbered from 0, so -1 means none. */
  lastCompletedStep: number;
  /** What to do after lastCompletedStep. Kept so a lost message can be re-sent. */
  nextStep: ImportStep | null;
  /**
   * The step of the message whose worker saved the job last. A worker runs several steps, so that message can
   * be behind lastCompletedStep; delivered again, it re-sends nextStep. Absent on older jobs: lastCompletedStep.
   */
  savedByStep?: number;
  states: StateRef[];
  /** Site-specific Service Management field IDs, found on the first page. Absent on older jobs. */
  serviceFields?: ServiceFieldIds;
  /** Sample history Plaudit generated, instead of the project's Jira history. Absent for Jira. */
  source?: 'sample';
  startedAt: string;
  heartbeatAt: string;
  completedAt: string | null;
  waitingUntil: string | null;
  error: ApiError | null;
}

export type ImportStep =
  | { kind: 'page'; step: number; pageToken: string | null }
  | { kind: 'finalize'; step: number };

/** Queue message body. */
export interface ImportMessage extends Record<string, unknown> {
  jobId: string;
  projectId: string;
  step: ImportStep;
  /** When the queue adapter sent it, in epoch milliseconds, so the log can show how long it waited. */
  sentAt?: number;
}

/** Longer than the longest platform retry delay of 15 minutes. */
export const STALL_AFTER_MS = 20 * 60 * 1000;

export function isActive(job: ImportJob): boolean {
  return job.status === 'queued' || job.status === 'running';
}

export function isStalled(job: ImportJob, now: number): boolean {
  const lastSign = Math.max(
    Date.parse(job.heartbeatAt),
    job.waitingUntil ? Date.parse(job.waitingUntil) : 0,
  );
  return isActive(job) && now - lastSign > STALL_AFTER_MS;
}

export function toProgress(job: ImportJob, now: number): ImportProgress {
  return {
    jobId: job.id,
    projectId: job.projectId,
    status: job.status,
    phase: job.phase,
    window: job.window,
    expectedCases: job.expectedCases,
    importedCases: job.importedCases,
    importedEvents: job.importedEvents,
    skippedCases: job.skippedCases,
    truncated: job.truncated,
    startedAt: job.startedAt,
    heartbeatAt: job.heartbeatAt,
    completedAt: job.completedAt,
    waitingUntil: job.waitingUntil,
    error: job.error,
    stalled: isStalled(job, now),
    ...(job.source === 'sample' ? { sample: true } : {}),
  };
}
