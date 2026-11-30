import type { ProjectSummary, TimeWindow } from '../../shared/schemas/api';
import type { CaseBundle, StateRef } from '../../shared/schemas/workflow';
import { NO_SERVICE_FIELDS, type EntryPage, type JiraClient } from '../integrations/jira/client';
import type { JiraIssue } from '../integrations/jira/schemas';
import { MAX_ENTRIES_PER_CASE } from '../../shared/schemas/workflow';
import { buildWindowJql, IMPORT_ORDER } from '../integrations/jira/jql';
import { normalizeIssue, type IssueExtras } from '../integrations/jira/normalize';
import { loadPseudonymizer } from '../security/pseudonymize';
import type { WorkflowStore } from '../storage/workflowStore';
import { AppError, toApiError } from './errors';
import { isActive, isStalled, type ImportJob, type ImportMessage, type ImportStep } from './importJob';
import { buildHoldout } from '../simulation/holdout';
import { buildModel } from '../simulation/model';
import { buildGroups } from './groups';
import { selectObserved, summarizeObserved } from './observations';
import { latestTransitions } from './recentTransitions';
import { sampleClient } from '../sample/sampleHistory';
import { readinessOf } from '../simulation/readiness';

export const PAGE_SIZE = 100;
export const MAX_CASES_PER_IMPORT = 5000;
export const MAX_RETRIES = 5;
/** Further worklog and comment requests allowed per page of 100 issues, so a page stays well inside its time limit. */
export const MAX_EXTRA_CALLS_PER_PAGE = 40;
/**
 * How long one worker invocation keeps starting import steps before it hands the rest to the queue. A hop
 * through the queue waits 10 to 25 seconds before it runs, far longer than most steps take, so steps run back
 * to back while time allows. Forge stops a worker at 300 seconds; the slowest page, with its waits for Jira,
 * fits in what is left.
 */
export const STEP_BUDGET_MS = 120_000;

export interface ImportDeps {
  store: WorkflowStore;
  /** Background client, acting as the app. */
  appClient: JiraClient;
  enqueue: (message: ImportMessage) => Promise<void>;
  now: () => number;
  newId: () => string;
  /** How long a worker may keep starting steps. Absent or 0: one step a message. */
  budgetMs?: number;
}

export interface StartRequest {
  project: ProjectSummary;
  window: TimeWindow;
  /** Issues the requesting user can see, for comparison with what the app can see. */
  expectedCases: number | null;
  /** Sample history instead of the project's Jira history. */
  source?: 'sample';
}

export async function startImport(deps: ImportDeps, request: StartRequest): Promise<ImportJob> {
  const existing = await deps.store.getJob(request.project.id);
  if (existing && isActive(existing) && !isStalled(existing, deps.now())) {
    throw new AppError('IMPORT_ALREADY_RUNNING', 'An import is already running for this project.');
  }
  if (request.source !== 'sample' && !(await deps.appClient.myPermissions(request.project.id, ['BROWSE_PROJECTS'])).has('BROWSE_PROJECTS')) {
    throw new AppError(
      'APP_LACKS_PROJECT_ACCESS',
      'Plaudit cannot browse this project. Ask a Jira administrator to give apps access to it.',
    );
  }

  const startedAt = iso(deps.now());
  const firstStep: ImportStep = { kind: 'page', step: 0, pageToken: null };
  const job: ImportJob = {
    id: deps.newId(),
    projectId: request.project.id,
    projectKey: request.project.key,
    projectName: request.project.name,
    status: 'queued',
    phase: 'queued',
    window: request.window,
    expectedCases: request.expectedCases,
    importedCases: 0,
    importedEvents: 0,
    skippedCases: 0,
    droppedChanges: 0,
    truncated: false,
    lastCompletedStep: -1,
    nextStep: firstStep,
    states: [],
    startedAt,
    heartbeatAt: startedAt,
    completedAt: null,
    waitingUntil: null,
    error: null,
    ...(request.source === 'sample' ? { source: 'sample' as const } : {}),
  };
  await deps.store.putJob(job);
  try {
    await send(deps, job, firstStep);
  } catch (error) {
    await deps.store.putJob({ ...job, status: 'failed', phase: 'done', error: toApiError(error), completedAt: iso(deps.now()) });
    throw error;
  }
  return job;
}

export type StepOutcome = 'processed' | 'resent' | 'ignored' | 'cancelled';

/**
 * Handles one queue message, then the steps after it while the budget lasts. The queue delivers at least once,
 * so every path is safe to repeat:
 *  - an already completed step is ignored;
 *  - the message whose worker saved the job last re-sends the step after, in case that worker stopped, or its
 *    send was lost, before the next message went out;
 *  - case writes replace whole cases, so repeating them changes nothing.
 * Each page saves the job as it finishes, so the page shows progress and nothing done is lost.
 */
export async function runImportStep(deps: ImportDeps, message: ImportMessage, installationId: string): Promise<{ outcome: StepOutcome; steps: number }> {
  const deadline = deps.now() + (deps.budgetMs ?? 0);
  let job = await deps.store.getJob(message.projectId);
  if (!job || job.id !== message.jobId || !isActive(job)) return { outcome: 'ignored', steps: 0 };

  const { step } = message.step;
  const savedBy = job.savedByStep ?? job.lastCompletedStep;
  if (step === job.lastCompletedStep || (step === savedBy && step < job.lastCompletedStep)) {
    if (!job.nextStep) return { outcome: 'ignored', steps: 0 };
    await send(deps, job, job.nextStep);
    return { outcome: 'resent', steps: 0 };
  }
  if (step < job.lastCompletedStep || step > job.lastCompletedStep + 1) return { outcome: 'ignored', steps: 0 };

  let current: ImportStep = message.step;
  for (let steps = 0; ; steps += 1) {
    if (await deps.store.isCancelRequested(job.projectId, job.id)) {
      await deps.store.putJob({ ...job, status: 'cancelled', phase: 'done', nextStep: null, waitingUntil: null, completedAt: iso(deps.now()) });
      return { outcome: 'cancelled', steps };
    }
    if (current.kind === 'finalize') {
      await finalize(deps, job, current);
      return { outcome: 'processed', steps: steps + 1 };
    }
    job = await importPage(deps, job, current, installationId, step);
    current = job.nextStep!;
    if (deps.now() >= deadline) {
      await send(deps, job, current);
      return { outcome: 'processed', steps: steps + 1 };
    }
  }
}

/** Imports one page and saves the job with the step after it, which it returns in nextStep. */
async function importPage(
  deps: ImportDeps,
  job: ImportJob,
  step: Extract<ImportStep, { kind: 'page' }>,
  installationId: string,
  /** The step of the message this worker started from. */
  messageStep: number,
): Promise<ImportJob> {
  const client = clientFor(deps, job);
  const statesList = step.step === 0 ? [...(await client.projectStatuses(job.projectId)).values()] : job.states;
  const serviceFields = step.step === 0 ? await client.serviceFieldIds() : (job.serviceFields ?? NO_SERVICE_FIELDS);
  const states = new Map<string, StateRef>(statesList.map((state) => [state.id, state]));

  const jql = buildWindowJql(job.projectId, job.window) + IMPORT_ORDER;
  const retrievedSoFar = job.importedCases + job.skippedCases;
  const pageSize = Math.min(PAGE_SIZE, MAX_CASES_PER_IMPORT - retrievedSoFar);
  const page = await client.searchIssues(jql, step.pageToken, pageSize, serviceFields);
  // Both need only the page's issues, so they are read at the same time.
  const [changelogs, extras] = await Promise.all([client.changelogs(page.issues.map((issue) => issue.id)), completeLists(client, page.issues)]);
  const pseudonymize = await loadPseudonymizer(deps.store);

  const bundles: CaseBundle[] = [];
  let skipped = page.invalid;
  let dropped = 0;
  for (const issue of page.issues) {
    const result = normalizeIssue(
      issue,
      changelogs.get(issue.id) ?? [],
      { installationId, projectId: job.projectId, importJobId: job.id, syncedAt: iso(deps.now()), states, pseudonymize },
      extras.get(issue.id),
    );
    if (result.ok) {
      bundles.push(result.bundle);
      dropped += result.droppedChanges;
    } else {
      skipped += 1;
    }
  }
  await deps.store.putBundles(job.projectId, bundles);

  const importedCases = job.importedCases + bundles.length;
  const skippedCases = job.skippedCases + skipped;
  const reachedLimit = importedCases + skippedCases >= MAX_CASES_PER_IMPORT;
  const hasMore = page.nextPageToken !== null;
  const nextStep: ImportStep =
    hasMore && !reachedLimit
      ? { kind: 'page', step: step.step + 1, pageToken: page.nextPageToken }
      : { kind: 'finalize', step: step.step + 1 };

  const updated: ImportJob = {
    ...job,
    status: 'running',
    phase: nextStep.kind === 'page' ? 'fetching' : 'analyzing',
    importedCases,
    importedEvents: job.importedEvents + bundles.reduce((sum, bundle) => sum + bundle.events.length, 0),
    skippedCases,
    droppedChanges: job.droppedChanges + dropped,
    truncated: hasMore && reachedLimit,
    states: statesList,
    serviceFields,
    lastCompletedStep: step.step,
    savedByStep: messageStep,
    nextStep,
    heartbeatAt: iso(deps.now()),
    waitingUntil: null,
  };
  await saveIfCurrent(deps, updated);
  return updated;
}

/**
 * Search results hold only the first part of long worklog and comment lists.
 * Fetches the rest, within a budget per page. Lists that cannot be completed
 * are marked truncated rather than guessed at.
 */
export async function completeLists(client: JiraClient, issues: readonly JiraIssue[]): Promise<Map<string, IssueExtras>> {
  const result = new Map<string, IssueExtras>();
  let budget = MAX_EXTRA_CALLS_PER_PAGE;
  const readAll = async (fetchPage: (startAt: number) => Promise<EntryPage | null>): Promise<{ entries: unknown[] | null; complete: boolean }> => {
    const entries: unknown[] = [];
    while (budget > 0 && entries.length < MAX_ENTRIES_PER_CASE) {
      budget -= 1;
      const page = await fetchPage(entries.length);
      if (!page) return { entries: null, complete: false };
      entries.push(...page.entries);
      if (page.entries.length === 0 || (page.total !== null && entries.length >= page.total)) return { entries, complete: true };
    }
    return { entries: entries.length > 0 ? entries : null, complete: false };
  };
  for (const issue of issues) {
    const extra: IssueExtras = {};
    const worklog = issue.fields.worklog;
    if (worklog && (worklog.total ?? 0) > worklog.worklogs.length) {
      const all = await readAll((startAt) => client.issueWorklogs(issue.id, startAt));
      if (all.entries) extra.worklogs = all.entries;
      if (!all.complete) extra.truncated = true;
    }
    const comment = issue.fields.comment;
    if (comment && (comment.total ?? 0) > comment.comments.length) {
      const all = await readAll((startAt) => client.issueComments(issue.id, startAt));
      if (all.entries) extra.comments = all.entries;
      if (!all.complete) extra.truncated = true;
    }
    if (Object.keys(extra).length > 0) result.set(issue.id, extra);
  }
  return result;
}

async function finalize(deps: ImportDeps, job: ImportJob, step: ImportStep): Promise<void> {
  const bundles = await deps.store.loadBundles(job.projectId);
  // A case this import did not touch is outside the window, or was deleted or hidden in Jira.
  const stale = new Set(
    bundles
      .filter((b) => b.case.importJobId !== job.id && b.case.syncedAt < job.startedAt)
      .map((b) => b.case.caseId),
  );
  const current = bundles.filter((b) => !stale.has(b.case.caseId));
  const finishedAt = iso(deps.now());
  await deps.store.putRecent(job.projectId, latestTransitions(current));
  const observed = selectObserved(current, job);
  const { index, records } = buildGroups(observed, job, finishedAt);
  await deps.store.putGroups(job.projectId, index, records);
  const holdout = buildHoldout(current, job);
  const model = buildModel(observed, job);
  await deps.store.putModel({ ...model, holdout: holdout.data, holdoutUnavailable: holdout.reason });
  const snapshot = summarizeObserved(observed, job, finishedAt);
  const readiness = readinessOf(model);
  await deps.store.putSnapshot({ ...snapshot, readiness });
  // Counts only, so a site's import can be diagnosed from the logs without any of its content.
  console.log(JSON.stringify({ msg: 'import finished', jobId: job.id, sample: job.source === 'sample', cases: snapshot.totals.cases, created: snapshot.totals.casesCreated, statusChanges: snapshot.totals.transitions, measuredVisits: readiness.measuredVisits, ready: readiness.ready }));
  if (stale.size > 0) await deps.store.deleteCases(job.projectId, stale);
  await saveIfCurrent(deps, {
    ...job,
    status: 'completed',
    phase: 'done',
    lastCompletedStep: step.step,
    nextStep: null,
    heartbeatAt: finishedAt,
    completedAt: finishedAt,
    waitingUntil: null,
  });
}

export async function failImport(deps: ImportDeps, message: ImportMessage, error: unknown): Promise<void> {
  const job = await deps.store.getJob(message.projectId);
  if (!job || job.id !== message.jobId || !isActive(job)) return;
  const at = iso(deps.now());
  await deps.store.putJob({ ...job, status: 'failed', phase: 'done', nextStep: null, heartbeatAt: at, completedAt: at, waitingUntil: null, error: toApiError(error) });
}

export async function noteWaiting(deps: ImportDeps, message: ImportMessage, seconds: number): Promise<void> {
  const job = await deps.store.getJob(message.projectId);
  if (!job || job.id !== message.jobId || !isActive(job)) return;
  const now = deps.now();
  await deps.store.putJob({ ...job, heartbeatAt: iso(now), waitingUntil: iso(now + seconds * 1000) });
}

/** A project's data may have been deleted, or a new import started, while this step ran. */
async function saveIfCurrent(deps: ImportDeps, job: ImportJob): Promise<void> {
  const latest = await deps.store.getJob(job.projectId);
  if (!latest || latest.id !== job.id) {
    throw new AppError('NOT_FOUND', 'This import was replaced or its data was deleted.');
  }
  await deps.store.putJob(job);
}

/** Jira, as the app, or the invented project for sample history. */
function clientFor(deps: ImportDeps, job: ImportJob): JiraClient {
  return job.source === 'sample' ? sampleClient(job.projectId, job.window) : deps.appClient;
}

function send(deps: ImportDeps, job: ImportJob, step: ImportStep): Promise<void> {
  return deps.enqueue({ jobId: job.id, projectId: job.projectId, step });
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}
