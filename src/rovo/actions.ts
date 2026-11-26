import type { GroupSummary, ObservationSnapshot, ProjectSummary } from '../../shared/schemas/api';
import { JiraApiError, type JiraClient } from '../integrations/jira/client';
import { isPlatformError } from '../resolvers/dispatch';
import { requireView } from '../security/access';
import { AppError, toApiError } from '../services/errors';
import { isActive } from '../services/importJob';
import type { WorkflowStore } from '../storage/workflowStore';
import { envelope, plain, summaryView, timeByStatusView, transitionsView, weeklyFlowView } from './present';
import { randomUUID } from 'node:crypto';
import { draftFromInput, saveDraft, type DraftInput } from '../simulation/drafts';
import { SIMULATION_RULE, simulationView } from './simulationView';

/**
 * Tools the Rovo agent calls. All read-only, all acting as the person chatting.
 * Inputs are written by a language model, so they are validated and never used
 * to decide access.
 */
export interface ActionDeps {
  store: WorkflowStore;
  userClient: JiraClient;
  newId?: () => string;
  now?: () => number;
}

export interface ActionPayload {
  projectKey?: unknown;
  fromStatus?: unknown;
  tag?: unknown;
  simulationName?: unknown;
  context?: { jira?: { projectKey?: unknown; projectId?: unknown } };
}

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,49}$/;
const PROJECT_ID = /^\d{1,19}$/;
const CHOICES = 10;

type View = (snapshot: ObservationSnapshot, payload: ActionPayload) => object;

const views = {
  summary: summaryView,
  timeByStatus: timeByStatusView,
  transitions: (snapshot, payload) =>
    transitionsView(snapshot, typeof payload.fromStatus === 'string' ? payload.fromStatus.slice(0, 200) : undefined),
  weeklyFlow: weeklyFlowView,
} satisfies Record<string, View>;
export type ActionName = keyof typeof views | 'simulation' | 'draft';

export async function runAction(name: ActionName, deps: ActionDeps, payload: ActionPayload): Promise<object> {
  try {
    const project = await resolveProject(deps, payload);
    if (!project) {
      const choices = await deps.userClient.searchProjects('', CHOICES);
      return {
        status: 'PROJECT_NEEDED',
        message: 'Ask which project to analyze.',
        projectsThisUserCanSee: choices.map((p) => `${plain(p.name)} (${p.key})`),
      };
    }
    await requireView(deps.userClient, project.id);

    if (name === 'simulation') return await simulationResult(deps, project.id, payload);
    if (name === 'draft') return await draftProfile(deps, project.id, payload);
    const [snapshot, job] = await Promise.all([deps.store.getSnapshot(project.id), deps.store.getJob(project.id)]);
    if (!snapshot) {
      return {
        status: 'NO_DATA',
        message:
          job && isActive(job)
            ? 'History is being imported now. No results exist yet.'
            : 'No history has been imported. A project administrator can import it on the Plaudit page in this project.',
      };
    }
    const scope = await resolveScope(deps, project.id, snapshot, payload.tag);
    if ('status' in scope) return scope;
    return {
      status: 'OK',
      ...envelope(scope.snapshot, scope.group),
      ...(job && isActive(job) ? { importNote: 'A newer import is running, so these results may soon change.' } : {}),
      result: views[name](scope.snapshot, payload),
    };
  } catch (error) {
    // Forge must see this one to ask the person for consent.
    if (isPlatformError(error)) throw error;
    const { code, message } = toApiError(error);
    if (code === 'INTERNAL') console.error(JSON.stringify({ msg: 'action failed', name, error: error instanceof Error ? error.name : 'unknown' }));
    return { status: 'ERROR', code, message };
  }
}

/** Saves a draft for a person to check. Never runs anything. */
async function draftProfile(deps: ActionDeps, projectId: string, payload: ActionPayload): Promise<object> {
  const model = await deps.store.getModel(projectId);
  if (!model) return { status: 'NO_DATA', message: 'History must be imported again before a technology can be drafted for this project.' };
  const draft = draftFromInput(model, payload as DraftInput, (deps.newId ?? randomUUID)(), new Date((deps.now ?? Date.now)()).toISOString());
  await saveDraft(deps.store, projectId, draft);
  return {
    status: 'DRAFT_SAVED',
    message:
      'The draft is saved but has not been run. Tell the person every figure you chose is an AI estimate, list them, and ask them to open the Simulate tab on the Plaudit page, check each figure, and run it. Do not describe any results.',
    estimatedByYou: draft.aiFields,
    filledWithDefaults: Object.keys(draft.technology).filter((key) => key !== 'name' && !draft.aiFields.includes(key as never)),
  };
}

/** The named simulation, or the newest finished one. */
async function simulationResult(deps: ActionDeps, projectId: string, payload: ActionPayload): Promise<object> {
  const finished = (await deps.store.listRuns(projectId)).filter((run) => run.status === 'completed');
  const wanted = typeof payload.simulationName === 'string' ? payload.simulationName.trim().toLowerCase() : '';
  const match = wanted ? finished.find((run) => run.name.toLowerCase() === wanted) : finished[0];
  if (!match) {
    return {
      status: 'NO_SIMULATION',
      message: wanted
        ? 'No finished simulation has that name. Offer the ones listed.'
        : 'No simulation has been run for this project. Explain that one can be run on the Simulate tab of the Plaudit page. Do not estimate the effect yourself.',
      finishedSimulations: finished.slice(0, 10).map((run) => plain(run.name)),
    };
  }
  const run = await deps.store.getRun(projectId, match.id);
  if (!run?.results) return { status: 'NO_SIMULATION', message: 'That simulation has no results.' };
  return { status: 'OK', rules: [SIMULATION_RULE], result: simulationView(run, run.results) };
}

/**
 * A tag that cannot be found is an error, not a fallback. Figures for the whole
 * project would otherwise be reported as if they described the tag.
 */
async function resolveScope(
  deps: ActionDeps,
  projectId: string,
  snapshot: ObservationSnapshot,
  tag: unknown,
): Promise<{ snapshot: ObservationSnapshot; group: GroupSummary | null } | { status: 'TAG_NOT_FOUND'; message: string; knownTags: string[] }> {
  const wanted = typeof tag === 'string' ? tag.trim().toLowerCase() : '';
  if (!wanted) return { snapshot, group: null };
  const groups = (await deps.store.getGroupIndex(projectId))?.groups ?? [];
  const matches = groups.filter((group) => group.name.toLowerCase() === wanted);
  const match = matches.find((group) => group.kind === 'tag') ?? matches[0];
  const stored = match && (await deps.store.getGroup(projectId, match.id));
  if (stored?.summary && stored.snapshot) return { snapshot: stored.snapshot, group: stored.summary };
  return {
    status: 'TAG_NOT_FOUND',
    message: 'No imported task has that tag or work type. Offer the known ones. Do not give figures for the whole project instead.',
    knownTags: groups.slice(0, 20).map((group) => plain(group.name)),
  };
}

/** The key the model extracted, or the project the person is looking at. Read as that person. */
async function resolveProject(deps: ActionDeps, payload: ActionPayload): Promise<ProjectSummary | null> {
  const requested = typeof payload.projectKey === 'string' ? payload.projectKey.trim().toUpperCase() : '';
  const { projectKey, projectId } = payload.context?.jira ?? {};
  const viewed = [projectId, projectKey].map((value) => String(value ?? '')).find((value) => PROJECT_ID.test(value) || PROJECT_KEY.test(value));
  const target = PROJECT_KEY.test(requested) ? requested : viewed;
  if (!target) return null;
  try {
    return await deps.userClient.getProject(target);
  } catch (error) {
    if (error instanceof JiraApiError && [400, 403, 404].includes(error.status)) {
      throw new AppError('PROJECT_ACCESS_DENIED', 'That project does not exist, or you do not have access to it.');
    }
    throw error;
  }
}
