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

      const now = Date.now();
      const project = generateProject({
        seed: 2026,
        count: 720,
        from: new Date(now - 100 * 86_400_000).toISOString(),
        to: new Date(now).toISOString(),
      });
      const harness = createHarness(project);
      harness.deps.now = Date.now;
      harness.runDeps.now = Date.now;

      // One message at a time with a pause, so import progress is visible.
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
          res.end(JSON.stringify(await runAction(name, harness.deps, { ...payload, context: { jira: { projectKey: 'DEMO', projectId: 10042 } } })));
        });
      });

      server.middlewares.use('/__preview/invoke', (req, res) => {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', async () => {
          res.setHeader('Content-Type', 'application/json');
          try {
            const { name, payload } = JSON.parse(body);
            res.end(JSON.stringify(await dispatch(name, harness.deps, payload, harness.ctx)));
          } catch (error) {
            res.statusCode = 500;
            res.end(JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: String(error) } }));
          }
        });
      });
    },
  };
}
