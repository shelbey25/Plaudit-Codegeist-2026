/** Forge entry points. Wiring only: every decision lives in a testable module. */
import { randomUUID } from 'node:crypto';
import { InvocationError, InvocationErrorCode, Queue, type AsyncEvent } from '@forge/events';
import Resolver from '@forge/resolver';
import { consumeImportMessage } from './events/importConsumer';
import { JiraClient } from './integrations/jira/client';
import { ForgeJiraTransport } from './integrations/jira/forgeTransport';
import { dispatch } from './resolvers/dispatch';
import { handlers, type HandlerDeps, type HandlerName } from './resolvers/handlers';
import { runAction, type ActionName, type ActionPayload } from './rovo/actions';
import type { ImportMessage } from './services/importJob';
import type { ImportDeps } from './services/importService';
import { ForgeKv } from './storage/forgeKv';
import { WorkflowStore } from './storage/workflowStore';

const importQueue = new Queue<ImportMessage>({ key: 'plaudit-import' });
const store = new WorkflowStore(new ForgeKv());

/** The worker has minutes to run, so it can sit out longer waits than a resolver. */
const importDeps = (maxInlineWaitSeconds: number): ImportDeps => ({
  store,
  appClient: new JiraClient(new ForgeJiraTransport('app'), { maxInlineWaitSeconds }),
  enqueue: async (body) => {
    await importQueue.push({ body, concurrency: { key: `import-${body.projectId}`, limit: 1 } });
  },
  now: Date.now,
  newId: randomUUID,
});

const resolverInstance = new Resolver();
for (const name of Object.keys(handlers) as HandlerName[]) {
  resolverInstance.define(name, ({ payload, context }) => {
    const deps: HandlerDeps = {
      ...importDeps(2),
      userClient: new JiraClient(new ForgeJiraTransport('user'), { maxInlineWaitSeconds: 2 }),
    };
    const contextProjectId: unknown = context.extension?.project?.id;
    return dispatch(name, deps, payload, {
      contextProjectId: contextProjectId === undefined ? null : String(contextProjectId),
    });
  });
}
export const resolver = resolverInstance.getDefinitions();

export async function importWorker(
  event: AsyncEvent<ImportMessage>,
  context: { installContext: string },
): Promise<InvocationError | void> {
  const decision = await consumeImportMessage(
    importDeps(20),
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
const action = (name: ActionName) => (payload: ActionPayload) =>
  runAction(name, { store, userClient: new JiraClient(new ForgeJiraTransport('user'), { maxInlineWaitSeconds: 5 }) }, payload ?? {});
export const getWorkflowSummary = action('summary');
export const getTimeByStatus = action('timeByStatus');
export const getTransitions = action('transitions');
export const getWeeklyFlow = action('weeklyFlow');
