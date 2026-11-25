# Plaudit

Plaudit is an Atlassian Forge app that observes how work actually moves through a Jira project, so that a proposed technology can later be simulated against that baseline before anyone pays for a pilot.

**Current state:** imports real Jira history, shows observations by tag, and simulates a proposed technology against the observed workflow with financial results. See [TASKS.md](TASKS.md) and [docs/simulation.md](docs/simulation.md).

## Commands

```bash
npm run install:all   # install backend and frontend dependencies
npm run verify        # typecheck, all tests, production build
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
| `simulation/` | Reserved for milestone 4 |
| `docs/` | [Architecture](docs/architecture.md), [assumptions](docs/assumptions.md), [installation](docs/installation.md), [demo site setup](docs/demo-site-setup.md), [simulation](docs/simulation.md), [milestone 1 summary](docs/milestone-1-summary.md) |
