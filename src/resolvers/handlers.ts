import { z } from 'zod';
import type {
  ImportProgress,
  ObservationSnapshot,
  OverviewResponse,
  ProjectSummary,
  RecentTransition,
  TimeWindow,
} from '../../shared/schemas/api';
import type { JiraClient } from '../integrations/jira/client';
import { buildWindowJql } from '../integrations/jira/jql';
import { requireAdmin, requireView } from '../security/access';
import { AppError } from '../services/errors';
import { isActive, isStalled, toProgress } from '../services/importJob';
import { startImport, type ImportDeps } from '../services/importService';

export const DEFAULT_WINDOW_DAYS = 90;
export const MAX_WINDOW_DAYS = 730;
const DAY_MS = 86_400_000;

export interface HandlerDeps extends ImportDeps {
  /** Acts as the person in the browser. */
  userClient: JiraClient;
}

export interface RequestContext {
  /** From the Forge resolver context, which the browser cannot change. */
  contextProjectId: string | null;
}

const projectId = z.string().regex(/^\d{1,19}$/, 'must be a numeric project ID');
const projectInput = z.object({ projectId: projectId.optional() });
const date = z.iso.datetime({ offset: true });
const startInput = projectInput
  .extend({
    days: z.number().int().min(1).max(MAX_WINDOW_DAYS).optional(),
    from: date.optional(),
    to: date.optional(),
  })
  .refine((v) => (v.from === undefined) === (v.to === undefined), 'from and to must be given together')
  .refine((v) => v.days === undefined || v.from === undefined, 'give either days or from and to, not both');
const searchInput = z.object({ query: z.string().max(100).default('') });
const recentInput = projectInput.extend({ limit: z.number().int().min(1).max(100).default(25) });

type Handler<T> = (deps: HandlerDeps, payload: unknown, ctx: RequestContext) => Promise<T>;

export const getOverview: Handler<OverviewResponse> = async (deps, payload, ctx) => {
  const id = resolveProjectId(parse(projectInput, payload).projectId, ctx);
  const permissions = await requireView(deps.userClient, id);
  const [project, job, snapshot] = await Promise.all([
    deps.userClient.getProject(id),
    deps.store.getJob(id),
    deps.store.getSnapshot(id),
  ]);
  return {
    project,
    permissions,
    importJob: job ? toProgress(job, deps.now()) : null,
    snapshot: snapshot ?? null,
    monitoring: {
      status: 'historical_only',
      message: 'Showing imported history. Live monitoring is not enabled in this version.',
    },
  };
};

/** Lists only projects the invoking user can see. */
export const listProjects: Handler<ProjectSummary[]> = async (deps, payload) =>
  deps.userClient.searchProjects(parse(searchInput, payload).query);

export const beginImport: Handler<ImportProgress> = async (deps, payload, ctx) => {
  const input = parse(startInput, payload);
  const id = resolveProjectId(input.projectId, ctx);
  await requireAdmin(deps.userClient, id);
  const window = resolveWindow(input, deps.now());
  const [project, expectedCases] = await Promise.all([
    deps.userClient.getProject(id),
    deps.userClient.countIssues(buildWindowJql(id, window)),
  ]);
  const job = await startImport(deps, { project, window, expectedCases });
  return toProgress(job, deps.now());
};

export const getImportProgress: Handler<ImportProgress | null> = async (deps, payload, ctx) => {
  const id = resolveProjectId(parse(projectInput, payload).projectId, ctx);
  await requireView(deps.userClient, id);
  const job = await deps.store.getJob(id);
  return job ? toProgress(job, deps.now()) : null;
};

export const cancelImport: Handler<{ requested: boolean }> = async (deps, payload, ctx) => {
  const id = resolveProjectId(parse(projectInput, payload).projectId, ctx);
  await requireAdmin(deps.userClient, id);
  const job = await deps.store.getJob(id);
  if (!job || !isActive(job)) return { requested: false };
  await deps.store.requestCancel(id, job.id);
  return { requested: true };
};

export const getSnapshot: Handler<ObservationSnapshot | null> = async (deps, payload, ctx) => {
  const id = resolveProjectId(parse(projectInput, payload).projectId, ctx);
  await requireView(deps.userClient, id);
  return (await deps.store.getSnapshot(id)) ?? null;
};

/**
 * The only response that names individual issues. Imports run as the app, which
 * may see issues this user cannot, so each issue is checked against the user.
 */
export const getRecentTransitions: Handler<RecentTransition[]> = async (deps, payload, ctx) => {
  const input = parse(recentInput, payload);
  const id = resolveProjectId(input.projectId, ctx);
  await requireView(deps.userClient, id);

  const candidates = await deps.store.getRecent(id);
  const visible = await deps.userClient.browsableIssues([...new Set(candidates.map((c) => c.caseId))]);
  return candidates
    .filter((c) => visible.has(c.caseId))
    .slice(0, input.limit)
    .map(({ caseId: _caseId, ...transition }) => transition);
};

export const deleteProjectData: Handler<{ deletedKeys: number }> = async (deps, payload, ctx) => {
  const id = resolveProjectId(parse(projectInput, payload).projectId, ctx);
  await requireAdmin(deps.userClient, id);
  const job = await deps.store.getJob(id);
  if (job && isActive(job) && !isStalled(job, deps.now())) {
    // A step in progress would write cases back after the deletion.
    throw new AppError('IMPORT_ALREADY_RUNNING', 'Cancel the running import before deleting data.');
  }
  return deps.store.deleteProject(id);
};

export const handlers = {
  getOverview,
  listProjects,
  beginImport,
  getImportProgress,
  cancelImport,
  getSnapshot,
  getRecentTransitions,
  deleteProjectData,
} as const;
export type HandlerName = keyof typeof handlers;

function parse<S extends z.ZodType>(schema: S, payload: unknown): z.infer<S> {
  const result = schema.safeParse(payload ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join('.');
    throw new AppError('INVALID_INPUT', `${path ? `${path}: ` : ''}${issue?.message ?? 'invalid input'}`);
  }
  return result.data;
}

function resolveProjectId(requested: string | undefined, ctx: RequestContext): string {
  const id = requested ?? ctx.contextProjectId;
  if (!id) throw new AppError('INVALID_INPUT', 'Select a project first.');
  return parse(projectId, id);
}

function resolveWindow(input: z.infer<typeof startInput>, now: number): TimeWindow {
  let from: number;
  let to: number;
  if (input.from !== undefined && input.to !== undefined) {
    from = Date.parse(input.from);
    to = Math.min(Date.parse(input.to), now);
  } else {
    to = now;
    from = now - (input.days ?? DEFAULT_WINDOW_DAYS) * DAY_MS;
  }
  if (from >= to) throw new AppError('INVALID_INPUT', 'The start of the range must be before its end, and not in the future.');
  if (to - from > MAX_WINDOW_DAYS * DAY_MS) {
    throw new AppError('INVALID_INPUT', `The range can be at most ${MAX_WINDOW_DAYS} days.`);
  }
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}
