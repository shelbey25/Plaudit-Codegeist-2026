/** Forge entry points. Wiring only: every decision lives in a testable module. */
import { randomUUID } from 'node:crypto';
import { InvocationError, InvocationErrorCode, Queue, type AsyncEvent } from '@forge/events';
import Resolver from '@forge/resolver';
import { consumeImportMessage } from './events/importConsumer';
import { consumeSimulationMessage } from './events/simulationConsumer';
import { STEP_BUDGET_MS as SIMULATION_BUDGET_MS, type SimulationMessage } from './simulation/runService';
import { JiraClient } from './integrations/jira/client';
import { ForgeJiraTransport } from './integrations/jira/forgeTransport';
import { ForgeGraphTransport } from './integrations/graph/forgeGraph';
import { approvedLlm } from './integrations/llm/forgeLlm';
import { cloudIdFromInstallContext } from './integrations/graph/teamworkGraph';
import { dispatch } from './resolvers/dispatch';
import { handlers, type HandlerDeps, type HandlerName } from './resolvers/handlers';
import { runAction, type ActionName, type ActionPayload } from './rovo/actions';
import type { ImportMessage } from './services/importJob';
import { STEP_BUDGET_MS as IMPORT_BUDGET_MS, type ImportDeps } from './services/importService';
import { ForgeKv } from './storage/forgeKv';
import { WorkflowStore } from './storage/workflowStore';

const importQueue = new Queue<ImportMessage>({ key: 'plaudit-import' });
const simulationQueue = new Queue<SimulationMessage>({ key: 'plaudit-simulate' });
const enqueueSimulation = async (body: SimulationMessage) => {
  // One worker at a time per run, so steps run in order.
  await simulationQueue.push({ body: { ...body, sentAt: Date.now() }, concurrency: { key: `sim-${body.runId}`, limit: 1 } });
};
const kv = new ForgeKv();
const store = new WorkflowStore(kv);

/** The worker has minutes to run, so it can sit out longer waits than a resolver, and run steps back to back. */
const importDeps = (maxInlineWaitSeconds: number, budgetMs = 0): ImportDeps => ({
  store,
  appClient: new JiraClient(new ForgeJiraTransport('app'), { maxInlineWaitSeconds }),
  enqueue: async (body) => {
    await importQueue.push({ body: { ...body, sentAt: Date.now() }, concurrency: { key: `import-${body.projectId}`, limit: 1 } });
  },
  now: Date.now,
  newId: randomUUID,
  budgetMs,
});

const resolverInstance = new Resolver();
for (const name of Object.keys(handlers) as HandlerName[]) {
  resolverInstance.define(name, ({ payload, context }) => {
    const deps: HandlerDeps = {
      ...importDeps(2),
      userClient: new JiraClient(new ForgeJiraTransport('user'), { maxInlineWaitSeconds: 2 }),
      enqueueSimulation,
      graph: new ForgeGraphTransport(),
      llm: name === 'describeTechnology' || name === 'getSimulationSetup' ? approvedLlm(kv) : undefined,
    };
    const contextProjectId: unknown = context.extension?.project?.id;
    const cloudId: unknown = context.cloudId;
    return dispatch(name, deps, payload, {
      contextProjectId: contextProjectId === undefined ? null : String(contextProjectId),
      cloudId: typeof cloudId === 'string' ? cloudId : cloudIdFromInstallContext(context.installContext),
    });
  });
}
export const resolver = resolverInstance.getDefinitions();

export async function importWorker(
  event: AsyncEvent<ImportMessage>,
  context: { installContext: string },
): Promise<InvocationError | void> {
  const decision = await consumeImportMessage(
    importDeps(20, IMPORT_BUDGET_MS),
    event.body,
    context.installContext,
    event.retryContext?.retryCount ?? 0,
  );
  if (decision.action === 'retry') {
    return new InvocationError({
      retryAfter: decision.afterSeconds,
      retryReason:
        decision.reason === 'rate_limited'
          ? InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED
          : InvocationErrorCode.FUNCTION_RETRY_REQUEST,
    });
  }
}

/** Rovo agent tools. Each one runs as the person chatting. */
const action = (name: ActionName) => (payload: ActionPayload, context?: { installContext?: string }) =>
  runAction(
    name,
    {
      store,
      userClient: new JiraClient(new ForgeJiraTransport('user'), { maxInlineWaitSeconds: 5 }),
      newId: randomUUID,
      now: Date.now,
      graph: new ForgeGraphTransport(),
      cloudId: cloudIdFromInstallContext(context?.installContext),
    },
    payload ?? {},
  );
export const getWorkflowSummary = action('summary');
export const getTimeByStatus = action('timeByStatus');
export const getTransitions = action('transitions');
export const getWeeklyFlow = action('weeklyFlow');
export const getSimulationResults = action('simulation');
export const draftTechnologyProfile = action('draft');
export const getWorkflowWalkthrough = action('walkthrough');
export const addTimeCost = action('addTimeCost');

export async function simulationWorker(event: AsyncEvent<SimulationMessage>): Promise<InvocationError | void> {
  const outcome = await consumeSimulationMessage(
    { store, enqueue: enqueueSimulation, now: Date.now, newId: randomUUID, budgetMs: SIMULATION_BUDGET_MS },
    event.body,
    event.retryContext?.retryCount ?? 0,
  );
  if (outcome === 'retry') return new InvocationError({ retryAfter: 10, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST });
}
