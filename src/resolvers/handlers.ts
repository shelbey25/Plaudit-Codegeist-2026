import { collectOrganizationContext, contextInsights, type GraphTransport } from '../integrations/graph/teamworkGraph';
import { z } from 'zod';
import type { OrganizationContextResponse } from '../../shared/schemas/api';
import type {
  GroupDetail,
  ImportProgress,
  LifecyclePage,
  LifecycleGroups,
  ObservationSnapshot,
  OverviewResponse,
  ProjectSummary,
  RecentTransition,
  TimeWindow,
  WeeklyBreakdown,
  WorkStructure,
} from '../../shared/schemas/api';
import type { JiraClient } from '../integrations/jira/client';
import { buildWindowJql } from '../integrations/jira/jql';
import { requireAdmin, requireView } from '../security/access';
import { AppError } from '../services/errors';
import { ALL_CASES } from '../services/groups';
import { isActive, isStalled, toProgress } from '../services/importJob';
import { startImport, type ImportDeps } from '../services/importService';
import { toLifecycle } from '../services/lifecycle';
import { lifecycleGroups, MAX_LIFECYCLE_GROUPS } from '../services/lifecycleGroups';
import { MAX_BREAKDOWN_SERIES, weeklyBreakdown } from '../services/weeklyBreakdown';
import { workStructure } from '../services/workStructure';
import { aiLabels } from '../../shared/aiLabels';
import { simulationConfigSchema, type SimulationRunView, type SimulationSetup, type SimulationSummary, type TechnologyDraft } from '../../shared/schemas/simulation';
import { cancelRun, deleteRun, startRun, toView, type SimulationMessage } from '../simulation/runService';
import { toSetup } from '../simulation/setup';
import { isSampleCase, sampleCount, sampleWindow } from '../sample/sampleHistory';
import type { LlmPort } from '../integrations/llm/llm';
import { describePrompt, draftFromAnswer, MAX_DESCRIPTION, type ContextPage } from '../simulation/describe';
import { MAX_DRAFTS, saveDraft } from '../simulation/drafts';
import { linkedConfluencePages } from '../services/linkedPages';

export const DEFAULT_WINDOW_DAYS = 90;
export const MAX_WINDOW_DAYS = 730;
/** One storage batch, and one permission check. */
export const LIFECYCLE_PAGE = 25;
const DAY_MS = 86_400_000;

export interface HandlerDeps extends ImportDeps {
  /** Acts as the person in the browser. */
  userClient: JiraClient;
  enqueueSimulation: (message: SimulationMessage) => Promise<void>;
  /** Teamwork Graph, as the person in the browser. Absent where it is not available. */
  graph?: GraphTransport;
  /** Forge LLMs. Absent where it is not available. */
  llm?: LlmPort;
}

export interface RequestContext {
  /** From the Forge resolver context, which the browser cannot change. */
  contextProjectId: string | null;
  /** The site, from the same context. Needed to name Jira objects in Teamwork Graph. */
  cloudId?: string | null;
}

/** Most of a resolver's 25 seconds, leaving room for the permission check and response. */
const CONTEXT_BUDGET_MS = 15_000;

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

const groupId = z.string().regex(/^[0-9a-f]{16}$/, 'must be a group ID');
const groupInput = projectInput.extend({ groupId });
const lifecycleInput = projectInput.extend({
  groupId: z.union([z.literal(ALL_CASES), groupId]).default(ALL_CASES),
  offset: z.number().int().min(0).max(100_000).default(0),
  /** 0 returns only the routes and detours, reading no task. */
  limit: z.number().int().min(0).max(LIFECYCLE_PAGE).default(LIFECYCLE_PAGE),
});

const lifecycleGroupsInput = projectInput.extend({ kind: z.enum(['tag', 'type', 'component', 'request_type']) });
const runId = z.string().regex(/^[0-9a-zA-Z-]{1,64}$/, 'must be a simulation ID');
const runInput = projectInput.extend({ runId });
const draftId = z.string().regex(/^[0-9a-zA-Z-]{1,64}$/, 'must be a draft ID');
const draftInput = projectInput.extend({ draftId });
const describeInput = projectInput.extend({ description: z.string().trim().min(10, 'Describe the technology in at least a sentence.').max(MAX_DESCRIPTION), useConfluence: z.boolean().default(true) });
/** Leaves time for the permission check and saving the draft inside a resolver's 25 seconds. */
const DESCRIBE_BUDGET_MS = 17_000;
const PAGES_BUDGET_MS = 3_000;
const startSimulationInput = projectInput.extend({ importJobId: z.string().min(1).max(128).optional(), name: z.string().trim().min(1).max(80), config: simulationConfigSchema, draftId: draftId.optional(), fromRunId: runId.optional() });

type Handler<T> = (deps: HandlerDeps, payload: unknown, ctx: RequestContext) => Promise<T>;

export const getOverview: Handler<OverviewResponse> = async (deps, payload, ctx) => {
  const id = resolveProjectId(parse(projectInput, payload).projectId, ctx);
  const permissions = await requireView(deps.userClient, id);
  const [project, job, snapshot, groups] = await Promise.all([
    deps.userClient.getProject(id),
    deps.store.getJob(id),
    deps.store.getSnapshot(id),
    deps.store.getGroupIndex(id),
  ]);
  return {
    project,
    permissions,
    importJob: job ? toProgress(job, deps.now()) : null,
    snapshot: snapshot ?? null,
    groups: groups ?? null,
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

/**
 * Replaces the project's history in Plaudit with invented sample history, so a
 * site without history can try every feature. Jira itself is not touched, and
 * the next import of real history replaces it.
 */
export const loadSampleHistory: Handler<ImportProgress> = async (deps, payload, ctx) => {
  const id = resolveProjectId(parse(projectInput, payload).projectId, ctx);
  await requireAdmin(deps.userClient, id);
  const project = await deps.userClient.getProject(id);
  const window = sampleWindow(deps.now());
  const job = await startImport(deps, { project, window, expectedCases: sampleCount(window), source: 'sample' });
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
  const visible = await visibleCases(deps, [...new Set(candidates.map((c) => c.caseId))]);
  return candidates
    .filter((c) => visible.has(c.caseId))
    .slice(0, input.limit)
    .map(({ caseId: _caseId, ...transition }) => transition);
};

/** Results for one tag or work type. Aggregates only, like the main snapshot. */
export const getGroup: Handler<GroupDetail> = async (deps, payload, ctx) => {
  const input = parse(groupInput, payload);
  const id = resolveProjectId(input.projectId, ctx);
  await requireView(deps.userClient, id);
  const stored = await deps.store.getGroup(id, input.groupId);
  if (!stored?.summary || !stored.snapshot) {
    throw new AppError('NOT_FOUND', 'That tag is not in the latest import. Choose another, or import again.');
  }
  return { group: stored.summary, snapshot: stored.snapshot };
};

/** Names individual issues, so each one is checked against the person asking. */
export const getLifecycles: Handler<LifecyclePage> = async (deps, payload, ctx) => {
  const input = parse(lifecycleInput, payload);
  const id = resolveProjectId(input.projectId, ctx);
  await requireView(deps.userClient, id);
  const stored = await deps.store.getGroup(id, input.groupId);
  if (!stored) {
    throw new AppError('NOT_FOUND', 'Task lifecycles are not available yet. Import again to create them.');
  }
  const paths = input.offset === 0 ? stored.paths : null;
  // Asked only for the routes and detours: no case, snapshot, or permission check is needed.
  if (input.limit === 0) return { items: [], nextOffset: null, total: stored.caseIds.length, paths };
  const snapshot = await deps.store.getSnapshot(id);
  if (!snapshot) {
    throw new AppError('NOT_FOUND', 'Task lifecycles are not available yet. Import again to create them.');
  }
  const caseIds = stored.caseIds.slice(input.offset, input.offset + input.limit);
  const visible = await visibleCases(deps, caseIds);
  const bundles = await deps.store.getCases(id, caseIds.filter((caseId) => visible.has(caseId)));
  const until = Date.parse(snapshot.window.to);
  const nextOffset = input.offset + input.limit;
  return {
    items: bundles.flatMap((bundle) => toLifecycle(bundle, until) ?? []),
    nextOffset: nextOffset < stored.caseIds.length ? nextOffset : null,
    total: stored.caseIds.length,
    paths,
  };
};

/**
 * Lifecycles summed up per tag, work type, request type, or component. Aggregates
 * only, like the snapshot, so no issue is named and no per-issue check is needed.
 */
export const getLifecycleGroups: Handler<LifecycleGroups> = async (deps, payload, ctx) => {
  const input = parse(lifecycleGroupsInput, payload);
  const id = resolveProjectId(input.projectId, ctx);
  await requireView(deps.userClient, id);
  const index = await deps.store.getGroupIndex(id);
  if (!index) throw new AppError('NOT_FOUND', 'Import again to see lifecycles by group. This import was made before groups existed.');
  const ofKind = index.groups.filter((g) => g.kind === input.kind);
  const shown = ofKind.slice(0, MAX_LIFECYCLE_GROUPS).map((g) => g.id);
  const records = await deps.store.getGroups(id, [ALL_CASES, ...shown]);
  return lifecycleGroups(input.kind, shown, records, records.get(ALL_CASES), ofKind.length - shown.length);
};

/**
 * Created, completed, and open work items a week for the largest groups of one kind, so the Overview can
 * show which kind of work drives a change. Aggregates only, like the snapshot.
 */
export const getWeeklyBreakdown: Handler<WeeklyBreakdown> = async (deps, payload, ctx) => {
  const input = parse(lifecycleGroupsInput, payload);
  const id = resolveProjectId(input.projectId, ctx);
  await requireView(deps.userClient, id);
  const [index, snapshot] = await Promise.all([deps.store.getGroupIndex(id), deps.store.getSnapshot(id)]);
  if (!index || !snapshot) throw new AppError('NOT_FOUND', 'Import again to compare groups week by week. This import was made before groups existed.');
  const ofKind = index.groups.filter((g) => g.kind === input.kind);
  const shown = ofKind.slice(0, MAX_BREAKDOWN_SERIES).map((g) => g.id);
  const records = await deps.store.getGroups(id, shown);
  return weeklyBreakdown(input.kind, shown, records, snapshot.weekly, ofKind.length - shown.length);
};

/**
 * Who does the work and how it connects, from stored history: groups of people, cover for each status,
 * links, parent items, and reassignments. Aggregates only, like the snapshot.
 */
export const getWorkStructure: Handler<WorkStructure> = async (deps, payload, ctx) => {
  const id = resolveProjectId(parse(projectInput, payload).projectId, ctx);
  await requireView(deps.userClient, id);
  const [model, snapshot] = await Promise.all([deps.store.getModel(id), deps.store.getSnapshot(id)]);
  if (!model || !snapshot) throw new AppError('NOT_FOUND', 'Import history to see who does the work and how it connects.');
  return workStructure(model, snapshot);
};

export const getSimulationSetup: Handler<SimulationSetup> = async (deps, payload, ctx) => {
  const id = resolveProjectId(parse(projectInput, payload).projectId, ctx);
  await requireView(deps.userClient, id);
  const model = await deps.store.getModel(id);
  if (!model) throw new AppError('NOT_FOUND', 'Import history again to enable simulation. The last import was made before it existed.');
  return { ...toSetup(model), aiFillEnabled: !!deps.llm };
};

export const startSimulation: Handler<SimulationRunView> = async (deps, payload, ctx) => {
  const input = parse(startSimulationInput, payload);
  const id = resolveProjectId(input.projectId, ctx);
  await requireView(deps.userClient, id);
  // AI estimates stay labelled while they are unchanged, whether the inputs came
  // from a draft or from an earlier run that used one.
  const drafts = input.draftId ? await deps.store.listDrafts(id) : [];
  const draft = drafts.find((d) => d.id === input.draftId);
  const earlier = !draft && input.fromRunId ? await deps.store.getRun(id, input.fromRunId) : undefined;
  const origin = draft ?? (earlier ? { technology: earlier.config.technology, aiFields: earlier.aiEstimatedFields ?? [] } : undefined);
  const aiFields = origin ? aiLabels(origin, input.config.technology) : [];
  const run = await startRun(runDeps(deps), id, input.name, input.config, aiFields, input.importJobId);
  // A draft that has been run lives on as the run, which keeps its labels.
  if (draft) await deps.store.putDrafts(id, drafts.filter((d) => d.id !== draft.id));
  return toView(run);
};

export const listSimulations: Handler<SimulationSummary[]> = async (deps, payload, ctx) => {
  const id = resolveProjectId(parse(projectInput, payload).projectId, ctx);
  await requireView(deps.userClient, id);
  return deps.store.listRuns(id);
};

export const getSimulation: Handler<SimulationRunView> = async (deps, payload, ctx) => {
  const input = parse(runInput, payload);
  const id = resolveProjectId(input.projectId, ctx);
  await requireView(deps.userClient, id);
  const run = await deps.store.getRun(id, input.runId);
  if (!run) throw new AppError('NOT_FOUND', 'That simulation no longer exists.');
  return toView(run);
};

export const cancelSimulation: Handler<{ cancelled: boolean }> = async (deps, payload, ctx) => {
  const input = parse(runInput, payload);
  const id = resolveProjectId(input.projectId, ctx);
  await requireView(deps.userClient, id);
  return { cancelled: await cancelRun(runDeps(deps), id, input.runId) };
};

export const deleteSimulation: Handler<{ deleted: boolean }> = async (deps, payload, ctx) => {
  const input = parse(runInput, payload);
  const id = resolveProjectId(input.projectId, ctx);
  await requireAdmin(deps.userClient, id);
  await deleteRun(runDeps(deps), id, input.runId);
  return { deleted: true };
};

export const listDrafts: Handler<TechnologyDraft[]> = async (deps, payload, ctx) => {
  const id = resolveProjectId(parse(projectInput, payload).projectId, ctx);
  await requireView(deps.userClient, id);
  return deps.store.listDrafts(id);
};

export const deleteDraft: Handler<{ deleted: boolean }> = async (deps, payload, ctx) => {
  const input = parse(draftInput, payload);
  const id = resolveProjectId(input.projectId, ctx);
  await requireView(deps.userClient, id);
  const drafts = await deps.store.listDrafts(id);
  await deps.store.putDrafts(id, drafts.filter((d) => d.id !== input.draftId));
  return { deleted: drafts.some((d) => d.id === input.draftId) };
};

/**
 * Teams, goals, and engineering work around the project, from Teamwork Graph,
 * read live as the viewer and never stored, so nobody sees another person's view.
 */
export const getOrganizationContext: Handler<OrganizationContextResponse> = async (deps, payload, ctx) => {
  const id = resolveProjectId(parse(projectInput, payload).projectId, ctx);
  await requireView(deps.userClient, id);
  if (!deps.graph || !ctx.cloudId || !/^[0-9a-f-]{36}$/.test(ctx.cloudId)) {
    throw new AppError('NOT_FOUND', 'Teamwork Graph is not available here.');
  }
  const [all, snapshot, model] = await Promise.all([deps.store.getGroup(id, ALL_CASES), deps.store.getSnapshot(id), deps.store.getModel(id)]);
  // Sample work items are invented, so there is nothing of theirs to look up, and its people are not this team.
  const sample = snapshot?.sample === true;
  const context = await collectOrganizationContext(deps.graph, {
    cloudId: ctx.cloudId,
    projectId: id,
    workItemIds: sample ? [] : (all?.caseIds ?? []).filter((caseId) => /^\d+$/.test(caseId)),
    budgetMs: CONTEXT_BUDGET_MS,
    now: deps.now,
    ...(sample ? { noWorkItems: SAMPLE_GRAPH_NOTE } : {}),
  });
  return {
    context,
    insights: contextInsights(context, sample ? { activePeople: null, modelPeople: null } : { activePeople: snapshot?.totals.distinctActors ?? null, modelPeople: model?.defaults.peopleAvailable ?? null }),
  };
};

/**
 * Fills a draft from a person's description, with Forge LLMs. The draft is
 * saved like the agent's, so its AI estimates stay labelled when run.
 */
export const describeTechnology: Handler<{ draft: TechnologyDraft; notes: string[]; pagesUsed: string[] }> = async (deps, payload, ctx) => {
  const input = parse(describeInput, payload);
  const id = resolveProjectId(input.projectId, ctx);
  await requireView(deps.userClient, id);
  if (!deps.llm) throw new AppError('AI_UNAVAILABLE', 'AI form filling is disabled here. Start from a blank form instead.');
  const model = await deps.store.getModel(id);
  if (!model) throw new AppError('NOT_FOUND', 'Import history again to describe a technology. The last import was made before simulation existed.');
  if ((await deps.store.listDrafts(id)).length >= MAX_DRAFTS) {
    throw new AppError('INVALID_INPUT', 'Delete an old AI draft before creating another one.');
  }
  // Titles of Confluence pages the team links to recent work, read as this person. Never stored.
  const pages: ContextPage[] = input.useConfluence
    ? await linkedConfluencePages(deps.userClient, (await deps.store.getGroup(id, ALL_CASES))?.caseIds ?? [], PAGES_BUDGET_MS, deps.now).catch(() => [])
    : [];
  let answer;
  try {
    answer = await withTimeout(deps.llm.callTool(describePrompt(model, input.description, pages)), DESCRIBE_BUDGET_MS);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error(JSON.stringify({ msg: 'describe failed', error: error instanceof Error ? error.name : 'unknown' }));
    throw new AppError('AI_UNAVAILABLE', error instanceof TimeoutError ? 'The AI took too long. Try a shorter description.' : 'The AI could not fill this in right now. Try again, or fill the form in yourself.');
  }
  if (answer.arguments === null || typeof answer.arguments !== 'object') {
    throw new AppError('AI_UNAVAILABLE', 'The AI did not return any figures. Try describing it differently, or fill the form in yourself.');
  }
  const { draft, notes } = draftFromAnswer(model, answer.arguments, input.description, deps.newId(), new Date(deps.now()).toISOString());
  await saveDraft(deps.store, id, draft);
  // Counts only, to watch what it costs.
  console.log(JSON.stringify({ msg: 'describe', inputTokens: answer.inputTokens, outputTokens: answer.outputTokens, pages: pages.length }));
  return { draft, notes, pagesUsed: pages.map((p) => p.title) };
};

class TimeoutError extends Error {}
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([promise, new Promise<T>((_, reject) => (timer = setTimeout(() => reject(new TimeoutError('timed out')), ms)))]).finally(() => clearTimeout(timer));
}

export const SAMPLE_GRAPH_NOTE = 'Goals and engineering work are not looked up for sample history, because its work items are invented.';

/**
 * Of these cases, those the person may see. Jira decides for real issues.
 * Sample cases are invented and have IDs no Jira issue can have.
 */
async function visibleCases(deps: HandlerDeps, caseIds: readonly string[]): Promise<Set<string>> {
  const real = caseIds.filter((caseId) => !isSampleCase(caseId));
  const visible = real.length > 0 ? await deps.userClient.browsableIssues(real) : new Set<string>();
  for (const caseId of caseIds) if (isSampleCase(caseId)) visible.add(caseId);
  return visible;
}

function runDeps(deps: HandlerDeps) {
  return { store: deps.store, enqueue: deps.enqueueSimulation, now: deps.now, newId: deps.newId };
}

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
  loadSampleHistory,
  getImportProgress,
  cancelImport,
  getSnapshot,
  getRecentTransitions,
  getGroup,
  getLifecycles,
  getLifecycleGroups,
  getWeeklyBreakdown,
  getWorkStructure,
  getSimulationSetup,
  startSimulation,
  listSimulations,
  getSimulation,
  cancelSimulation,
  deleteSimulation,
  listDrafts,
  deleteDraft,
  describeTechnology,
  getOrganizationContext,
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
