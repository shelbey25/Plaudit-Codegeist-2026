import { generateProject, type SyntheticProject } from '../../fixtures/syntheticJira';
import { consumeImportMessage, type ConsumerDecision } from '../../src/events/importConsumer';
import { JiraClient } from '../../src/integrations/jira/client';
import type { HandlerDeps, RequestContext } from '../../src/resolvers/handlers';
import type { ImportMessage } from '../../src/services/importJob';
import type { RunDeps, SimulationMessage } from '../../src/simulation/runService';
import { consumeSimulationMessage } from '../../src/events/simulationConsumer';
import { WorkflowStore } from '../../src/storage/workflowStore';
import { FakeJira, type FakeJiraOptions } from './fakeJira';
import { MemoryKv } from './memoryKv';

export const NOW = Date.parse('2026-11-25T12:00:00.000Z');
export const INSTALLATION = 'ari:cloud:jira::site/test';

export function smallProject(count = 40, seed = 7): SyntheticProject {
  return generateProject({ seed, count, from: '2026-08-28T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' });
}

export function createHarness(project: SyntheticProject, options: { user?: FakeJiraOptions; app?: FakeJiraOptions } = {}) {
  const kv = new MemoryKv();
  const store = new WorkflowStore(kv);
  const userJira = new FakeJira(project, options.user);
  const appJira = new FakeJira(project, options.app);
  const queue: ImportMessage[] = [];
  const simQueue: SimulationMessage[] = [];
  let ids = 0;
  let clock = NOW;
  const sleep = async () => {};
  const deps: HandlerDeps = {
    store,
    userClient: new JiraClient(userJira, { sleep }),
    appClient: new JiraClient(appJira, { sleep }),
    enqueue: async (message) => {
      queue.push(structuredClone(message));
    },
    now: () => clock,
    newId: () => `job-${(ids += 1)}`,
    enqueueSimulation: async (message) => {
      simQueue.push(structuredClone(message));
    },
  };
  const runDeps: RunDeps = { store, enqueue: deps.enqueueSimulation, now: () => clock, newId: deps.newId };
  const ctx: RequestContext = { contextProjectId: project.project.id };
  const consume = (message: ImportMessage, retryCount = 0): Promise<ConsumerDecision> =>
    consumeImportMessage(deps, message, INSTALLATION, retryCount);

  return {
    kv, store, userJira, appJira, queue, simQueue, deps, ctx, consume, runDeps,
    consumeSimulation: (message: SimulationMessage, retryCount = 0) => consumeSimulationMessage(runDeps, message, retryCount),
    async drainSimulations(): Promise<void> {
      for (let guard = 0; simQueue.length > 0; guard += 1) {
        if (guard > 500) throw new Error('simulation queue did not drain');
        await consumeSimulationMessage(runDeps, simQueue.shift()!, 0);
      }
    },
    advance: (ms: number) => {
      clock += ms;
    },
    async drain(): Promise<void> {
      for (let guard = 0; queue.length > 0; guard += 1) {
        if (guard > 500) throw new Error('queue did not drain');
        clock += 1000;
        await consume(queue.shift()!);
      }
    },
  };
}
