import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // The simulation suites are CPU-bound. Limit parallel jobs so manifest validation
    // and worker integration tests can finish within their normal timeouts.
    maxWorkers: 4,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'shared/**/*.ts'],
      exclude: ['src/index.ts'],
    },
  },
});
