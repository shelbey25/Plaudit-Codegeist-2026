import type { GroupSummary, ObservationSnapshot, ProjectSummary } from '../../shared/schemas/api';
import { JiraApiError, type JiraClient } from '../integrations/jira/client';
import { isPlatformError } from '../resolvers/dispatch';
import { requireView } from '../security/access';
import { AppError, toApiError } from '../services/errors';
import { isActive } from '../services/importJob';
import type { WorkflowStore } from '../storage/workflowStore';
import { envelope, plain, SAMPLE_NOTE, summaryView, timeByStatusView, transitionsView, weeklyFlowView } from './present';
import { randomUUID } from 'node:crypto';
import { addSideEffect, draftFromInput, findDraft, saveDraft, type DraftInput, type SideEffectInput } from '../simulation/drafts';
import { describeEffect } from '../simulation/analysis';
import { WALKTHROUGH_RULE, walkthroughView } from './walkthrough';
import { collectOrganizationContext, contextInsights, type GraphTransport } from '../integrations/graph/teamworkGraph';
import { ALL_CASES } from '../services/groups';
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
  /** Teamwork Graph as the person chatting, and the site it belongs to. Optional: the agent works without them. */
  graph?: GraphTransport;
  cloudId?: string | null;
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
export type ActionName = keyof typeof views | 'simulation' | 'draft' | 'walkthrough' | 'addTimeCost';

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
    if (name === 'walkthrough') return await walkthrough(deps, project.id, payload);
    if (name === 'addTimeCost') return await addTimeCost(deps, project.id, payload);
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
  const draft = { ...draftFromInput(model, payload as DraftInput, (deps.newId ?? randomUUID)(), new Date((deps.now ?? Date.now)()).toISOString()), source: 'rovo' as const };
  await saveDraft(deps.store, projectId, draft);
  return {
    status: 'DRAFT_SAVED',
    ...(model.sample ? { historySource: SAMPLE_NOTE } : {}),
    message:
      'The draft is saved but has not been run. Tell the person every figure you chose is an AI estimate, list them, and ask them to open the Simulate tab on the Plaudit page, check each figure, and run it. Do not describe any results.',
    estimatedByYou: draft.aiFields,
    filledWithDefaults: Object.keys(draft.technology).filter((key) => key !== 'name' && !draft.aiFields.includes(key as never)),
  };
}

/** The workflow step by step, with evidence, for the agent to reason through. */
async function walkthrough(deps: ActionDeps, projectId: string, payload: ActionPayload): Promise<object> {
  const [model, snapshot, drafts] = await Promise.all([deps.store.getModel(projectId), deps.store.getSnapshot(projectId), deps.store.listDrafts(projectId)]);
  if (!model) return { status: 'NO_DATA', message: 'History must be imported again before the workflow can be walked through.' };
  const draft = findDraft(drafts, (payload as { draftName?: unknown }).draftName);
  const view = walkthroughView(model, snapshot ?? null, draft);
  const organization = model.sample
    ? 'Not looked up for sample history, because its work items and people are invented.'
    : await organizationFor(deps, projectId, model.defaults.peopleAvailable, snapshot?.totals.distinctActors ?? null);
  return { status: 'OK', ...(model.sample ? { historySource: SAMPLE_NOTE } : {}), rules: [WALKTHROUGH_RULE], result: { ...view, organization } };
}

/** Teams and goals from Teamwork Graph, if it can be read as this person in chat. Small, so the action answers quickly. */
async function organizationFor(deps: ActionDeps, projectId: string, modelPeople: number, activePeople: number | null): Promise<object | string> {
  if (!deps.graph || !deps.cloudId) return 'Not available in chat. The Organization tab on the Plaudit page shows teams and goals from Teamwork Graph.';
  try {
    const all = await deps.store.getGroup(projectId, ALL_CASES);
    const context = await collectOrganizationContext(deps.graph, {
      cloudId: deps.cloudId,
      projectId,
      workItemIds: (all?.caseIds ?? []).filter((id) => /^\d+$/.test(id)),
      sampleSize: 10,
      budgetMs: 8_000,
      now: deps.now,
    });
    return {
      insights: contextInsights(context, { activePeople, modelPeople }),
      teams: context.teams.map((t) => ({
        team: plain(t.name),
        members: t.members === null ? 'Unknown' : String(t.members),
        alsoWorksIn: t.otherProjects === undefined || t.otherProjects === null ? 'Unknown' : t.otherProjects.map((p) => plain(p.name)).join(', ') || 'Only this project',
      })),
      goals: context.goals.map((g) => ({ goal: plain(g.name), due: g.due ?? 'No due date', recentWorkItemsLinked: String(g.workItems) })),
      notes: context.notes,
    };
  } catch {
    return 'Teamwork Graph could not be read from chat. The Organization tab on the Plaudit page may show it.';
  }
}

/** Adds one new time cost to a draft. Never runs anything. */
async function addTimeCost(deps: ActionDeps, projectId: string, payload: ActionPayload): Promise<object> {
  const [model, drafts] = await Promise.all([deps.store.getModel(projectId), deps.store.listDrafts(projectId)]);
  if (!model) return { status: 'NO_DATA', message: 'History must be imported again before new time costs can be added.' };
  const draft = findDraft(drafts, (payload as { draftName?: unknown }).draftName);
  if (!draft) {
    return {
      status: 'NO_DRAFT',
      message: 'There is no draft with that name. Draft the technology first with draft-technology-profile.',
      drafts: drafts.map((d) => plain(d.technology.name)),
    };
  }
  const { draft: updated, effect, defaults } = addSideEffect(model, draft, payload as SideEffectInput);
  await deps.store.putDrafts(projectId, drafts.map((d) => (d.id === updated.id ? updated : d)));
  return {
    status: 'DRAFT_UPDATED',
    message: 'Saved to the draft, not run. Tell the person this is an AI estimate they should check in the Simulate tab before running.',
    draft: plain(updated.technology.name),
    added: `${plain(effect.label)}: ${describeEffect(effect, model, model.defaults.peopleAvailable)}`,
    ...(defaults.length > 0 ? { defaultsUsed: defaults } : {}),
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
  return { status: 'OK', ...(run.sampleHistory ? { historySource: SAMPLE_NOTE } : {}), rules: [SIMULATION_RULE], result: simulationView(run, run.results) };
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
    message: 'No imported task has that tag, work type, request type, or component. Offer the known ones. Do not give figures for the whole project instead.',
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
