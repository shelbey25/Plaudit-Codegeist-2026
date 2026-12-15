# Plaudit

Plaudit helps support leads decide which tools to pilot. It uses Jira history to compare work with and without a proposed technology, including review time, mistakes, training, learning costs and the share of freed time that could actually reduce spending.

**Try the Codegeist demo** with [the judge walkthrough](docs/codegeist-demo.md). Choose **Load sample history → Simulate**, run the drafting assistant at 85% and 70% accuracy, then select **Compare runs**. Open **Decision brief** on either result for the assumptions and pilot plan. No AI connection is needed for the sample.

## Commands

```bash
npm run install:all   # install backend and frontend dependencies
npm run verify        # typecheck, regular tests, production build
npm run verify:demo   # test seven rolling sample dates and a 5,000-case import and simulation
npm run preview:ui    # UI at http://127.0.0.1:5178 with synthetic data, no Jira needed
```

To run it in Jira, follow [docs/installation.md](docs/installation.md).

## Layout

| Path | Contents |
|---|---|
| `manifest.yml` | Forge modules, scopes, runtime |
| `src/` | Forge backend: resolvers, import worker, Jira client, storage, security |
| `shared/schemas/` | Vendor-neutral workflow schema, and types shared with the UI |
| `static/frontend/` | React Custom UI |
| `static/frontend/dev/` | Local preview only, never deployed |
| `fixtures/` | Synthetic data generator for tests and preview, never deployed |
| `tests/` | Unit and integration tests |
| `src/simulation/` | Workflow model, simulation, validation, financial projections and sensitivity |
| `shared/sampleScenarios.ts` | Editable sample inputs used by both the interface and tests |
| `docs/` | [Architecture](docs/architecture.md), [assumptions](docs/assumptions.md), [installation](docs/installation.md), [demo site setup](docs/demo-site-setup.md), [simulation](docs/simulation.md), [milestone 1 summary](docs/milestone-1-summary.md) |
