import path from 'node:path';
import type { Plugin } from 'vite';

/**
 * LOCAL PREVIEW ONLY. Executes the production resolvers and import worker in
 * Node, using the same test doubles as the automated tests.
 */
export function previewBackend(): Plugin {
  const repo = path.resolve(import.meta.dirname, '../../..');
  return {
    name: 'plaudit-preview-backend',
    async configureServer(server) {
      const load = (file: string) => server.ssrLoadModule(path.join(repo, file));
      const { createHarness } = await load('tests/support/harness.ts');
      const { generateProject } = await load('fixtures/syntheticJira.ts');
      const { dispatch } = await load('src/resolvers/dispatch.ts');
      const { runAction } = await load('src/rovo/actions.ts');
      const { FakeGraph } = await load('tests/support/fakeGraph.ts');
      const { STEP_BUDGET_MS: importBudget } = await load('src/services/importService.ts');
      const { STEP_BUDGET_MS: simulationBudget } = await load('src/simulation/runService.ts');

      const now = Date.now();
      const project = generateProject({
        seed: 2026,
        count: 720,
        activity: true,
        from: new Date(now - 100 * 86_400_000).toISOString(),
        to: new Date(now).toISOString(),
      });
      const harness = createHarness(project);
      harness.deps.now = Date.now;
      // A stand-in for Teamwork Graph, so the panel can be previewed. Names are invented.
      const cloudId = '0b6c2b8e-3f0a-4d6e-9a51-2d3c4e5f6a7b';
      const goal = { id: 'goal-1', name: 'Resolve support requests within one working day', dueDateEndedAt: '2027-06-30T00:00:00.000Z' };
      const items = Object.fromEntries(
        project.issues.map(({ issue }: { issue: { id: string } }, i: number) => [
          `ari:cloud:jira:${cloudId}:issue/${issue.id}`,
          { goals: i % 3 === 0 ? [goal] : [], pullRequests: i % 5 === 0 ? [{ status: 'MERGED' }] : [] },
        ]),
      );
      const graph = new FakeGraph({ teams: [{ id: 'team-1', displayName: 'Service desk (synthetic)', members: Array.from({ length: 9 }, (_, i) => `user-${i}`) }], items });
      const deps = { ...harness.deps, graph };
      const ctx = { ...harness.ctx, cloudId };
      harness.runDeps.now = Date.now;
      // Workers run steps back to back while their budget lasts, as on Forge.
      harness.deps.budgetMs = importBudget;
      harness.runDeps.budgetMs = simulationBudget;

      // One message at a time with a pause, like a hop through the Forge queue.
      let busy = false;
      const timer = setInterval(async () => {
        if (busy) return;
        const message = harness.queue[0];
        const simulation = harness.simQueue[0];
        if (!message && !simulation) return;
        busy = true;
        try {
          if (message) {
            harness.queue.shift();
            await harness.consume(message);
          } else {
            harness.simQueue.shift();
            await harness.consumeSimulation(simulation!);
          }
        } finally {
          busy = false;
        }
      }, 900);
      server.httpServer?.on('close', () => clearInterval(timer));

      // Calls an agent action as Rovo would, so drafts can be previewed without Rovo.
      server.middlewares.use('/__preview/agent', (req, res) => {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', async () => {
          res.setHeader('Content-Type', 'application/json');
          const { name, payload } = JSON.parse(body);
          res.end(JSON.stringify(await runAction(name, { ...deps, cloudId }, { ...payload, context: { jira: { projectKey: 'DEMO', projectId: 10042 } } })));
        });
      });

      server.middlewares.use('/__preview/invoke', (req, res) => {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', async () => {
          res.setHeader('Content-Type', 'application/json');
          try {
            const { name, payload } = JSON.parse(body);
            res.end(JSON.stringify(await dispatch(name, deps, payload, ctx)));
          } catch (error) {
            res.statusCode = 500;
            res.end(JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: String(error) } }));
          }
        });
      });
    },
  };
}
