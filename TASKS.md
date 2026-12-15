# Plaudit: implementation plan

Tracks status, dependencies, and acceptance criteria. Requirements are in [Spec.md](Spec.md) and [Context.md](Context.md). Decisions and deviations are in [docs/architecture.md](docs/architecture.md).

**Submission deadline: December 22, 2026, 12:00 pm Pacific** ([official rules](https://codegeist2026.devpost.com/rules)). Plan written November 25, 2026 (27 days out). Target feature freeze: December 18.

Status: `[ ]` not started, `[~]` in progress, `[x]` done and tested, `[!]` blocked on a person or an external system.

## What the official sources changed about the plan

| Finding | Source | Effect |
|---|---|---|
| Judges must install from an installation link and it must run as shown in the video. | [Rules §4](https://codegeist2026.devpost.com/rules) | Fewer moving parts at install time is worth real points. Production deploy and sharing is its own milestone (M8). |
| No rule prohibits external hosting, and there is no "Runs on Atlassian" prize this year. | Rules §4 and §8 | Railway is permitted. It is still a risk, see ADR-007. |
| Forge Containers (Preview) can run Python on Atlassian infrastructure, with no free allowance. | [Containers](https://developer.atlassian.com/platform/forge/containers-reference/), [pricing](https://developer.atlassian.com/platform/forge/containers-reference/pricing/) | Third hosting option for SimPy. Decide at gate G1. |
| Bonus prizes: Rovo agents, Atlassian MCP, Teamwork Graph, Marketplace. One grand plus one bonus per submission. | Rules §8 | Rovo agent stays P1. MCP is cheap once Rovo actions exist. |
| `/rest/api/3/search` is being removed. | [Jira OpenAPI](https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json) | Use `/rest/api/3/search/jql` with `nextPageToken`. |
| REST cannot set historical timestamps, and public reports say Jira Cloud JSON import does not reliably persist changelog history. | [JRACLOUD-81990](https://jira.atlassian.com/browse/JRACLOUD-81990), [JRACLOUD-98370](https://jira.atlassian.com/browse/JRACLOUD-98370) | A realistic demo history cannot be created the day before. M2 is **time critical**. |

## Dependency graph

```
M1 Foundation + ingestion
 ├─> M2 Demo data (start immediately, needs wall-clock time)
 ├─> M3 Reconstruction + Explorer ─> M4 Simulation ─> M5 Technology Lab ─> M6 Finance + Results
 └─> M7a Continuous monitoring                           └─> M7b..e P1 differentiators
                                        M6 ─> M8 Hardening + submission
```

## Decision gates

- **G1 (decided November 25):** in-app TypeScript. See ADR-007.
- **G2 (before M5):** LLM provider for profile generation: Forge LLMs API or external. Owner: product lead.
- **G3 (Dec 14):** drop any P1 work that is not demonstrable.

---

## M1: Forge foundation, ingestion, observations (P0)

Depends on: nothing. Spec: FR-001, FR-003, parts of FR-005 and FR-024, §5, §17.

| ID | Task | Depends | Acceptance criteria | Status |
|---|---|---|---|---|
| 1.1 | Repository architecture, TypeScript, Vitest, Vite | - | `npm test`, `npm run typecheck`, `npm run build` pass from a clean clone | [x] |
| 1.2 | Generic workflow schema (Zod, versioned) | 1.1 | Contains no Jira types. Rejects malformed events | [x] |
| 1.3 | Jira client: search, changelog bulk fetch, statuses, permissions, counts | 1.1 | Paginates both APIs. Honours `Retry-After`. Validates responses. Only documented endpoints | [x] |
| 1.4 | Normalizer: Jira to workflow events | 1.2, 1.3 | Deterministic event IDs. Chronological. Handles missing data, duplicates, and epoch or ISO timestamps | [x] |
| 1.5 | Pseudonymization | 1.2 | No account ID, name, email, summary, or description is stored | [x] |
| 1.6 | Forge KVS storage behind a port | 1.2 | Re-import creates no duplicates. Respects 25-key batch and 240 KiB value limits | [x] |
| 1.7 | Async import job: paged, resumable, cancellable | 1.3 to 1.6 | At-least-once delivery is safe. Progress is visible. Failures are reported | [x] |
| 1.8 | Project access control | 1.3 | Every resolver checks the invoking user. Import and delete need project admin | [x] |
| 1.9 | Observation and data-quality service | 1.4 | Transitions, elapsed times, reopenings, coverage, and warnings match hand-computed fixtures | [x] |
| 1.10 | Custom UI dashboard | 1.7 to 1.9 | Import, progress, observations, and quality render. Empty, error, and loading states exist. Light and dark | [x] |
| 1.11 | Manifest, least-privilege scopes | 1.7 | `forge lint` passes | [x] full `forge lint` passes; eligible for Runs on Atlassian |
| 1.12 | Import at least 500 issues end to end (synthetic API responses) | 1.7 | Integration test asserts exact counts | [x] |
| 1.13 | Register, deploy, install on a real site | 1.11 | App opens in a Jira project and imports real issues | [~] first live import completed without errors on Nov 25 (one page, so at most 100 issues); counts still to be compared with Jira |

## M1.1: Tags and lifecycles (added November 25 on request)

| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| 1.14 | Import Jira labels as tags | Counts match the source labels. Works when no labels exist | [x] |
| 1.15 | Results per tag and work type, and the most common routes | Matches the main results when every task has the tag | [x] |
| 1.16 | Each task's lifecycle, paged, hiding tasks the person cannot see | Every tagged task appears exactly once | [x] |
| 1.17 | Rovo agent answers for a tag, and never falls back to the whole project | Unknown tag returns the known tags, no figures | [x] |
| 1.18 | Select several tags at once | | [ ] not planned yet |

## M2: Demonstration data (P0, time critical)

Depends on: 1.13 for verification only. Spec §19.

| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| 2.0 | Check whether the seeded data on a Forge demo site includes service issues with realistic, backdated changelogs | Written finding. If yes, 2.1 may be unnecessary | [ ] |
| 2.1 | Seeder that creates issues and transitions **in real time** in an authorized dev project over about three weeks | Real changelogs with real timestamps. Every issue labelled `plaudit-demo-data` | [ ] |
| 2.2 | Deterministic synthetic generator (500 to 1,000 issues, six categories, escalation, review, reopening) | Same seed gives identical output. Labelled as demonstration data everywhere it appears | [ ] |
| 2.3 | In-app "Load demonstration dataset" for judges with an empty site | Distinct source system `demo`. Persistent banner. Removable. Uses the same normalizer output and pipeline | [ ] |
| 2.4 | Test whether JSON import into a Jira project persists history | Written finding, pass or fail | [ ] |
| 2.5 | `docs/demo.md` population instructions | A teammate can follow it unaided | [ ] |

## M3: Workflow reconstruction and Explorer (P0)

Depends on: M1. Spec: FR-004 to FR-007, Page 2.

| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| 3.1 | Process discovery: directed graph with frequencies and probabilities | Outgoing probabilities sum to 1. Cycles, branches, and terminals handled | [ ] |
| 3.2 | Time modelling: waiting vs processing with explicit assumptions | Elapsed time never labelled labour. Unknown parameters are configurable | [ ] |
| 3.3 | JSM enrichment: request type, SLA cycles, worklogs, issue links, comment timestamps | Works when each field is absent. Comment bodies are never stored | [x] plus components and resolutions; checked on synthetic data shaped like the documented responses, not yet on a real service project |
| 3.4 | Baseline model: arrivals, task categories, duration distributions, pools, calendars | Versioned `WorkflowModel`. Empirical first, parametric fallback is flagged | [~] model built from history; no working calendars |
| 3.5 | Bottleneck ranking by measurable effect | Ranking reproduces on fixtures. Each rank cites its evidence | [ ] |
| 3.6 | React Flow Explorer with node detail panel | Keyboard reachable. Legible at 30 nodes | [ ] |

## M4: Baseline simulation (P0)

Depends on: M3, G1. Spec: FR-013, FR-014, FR-017.

| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| 4.1 | Discrete-event engine: arrivals, queues, capacity, routing, rework | Matches M/M/1 and M/M/c theory within tolerance | [x] matches M/D/1 theory |
| 4.2 | Seeded replications, common random numbers | Identical inputs and seed give byte-identical output | [x] |
| 4.3 | Async execution with progress and cancel | 100 replications of 30 days finish within platform limits | [x] queued batches of 20 |
| 4.4 | Authenticated channel to the engine | Rejects unauthenticated calls. Sends no personal data | [x] not needed: the engine runs inside Forge |
| 4.5 | Working hours (FR-006) | Work waits for the next open hour; utilization measured against open time | [x] one schedule per team, with UTC offset; no holidays or shifts |

## M5: Technology Lab and intervention (P0)

Depends on: M4. Spec: FR-008, FR-010, FR-015, FR-016.

| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| 5.1 | `TechnologyProfile` schema, editor, persistence | Every parameter tagged measured, assumed, or AI-estimated | [~] in the simulation form; AI-drafted profiles from the Rovo agent, labelled AI estimate while unchanged; no separate profile library |
| 5.2 | Interventions: replace, accelerate, insert, reroute, auto-resolve, capacity, review | Zero adoption reproduces the baseline. No-op intervention is equivalent | [~] replace, accelerate, auto-resolve, human review, and new time it adds (slower work, inserted steps, training); not reroute or several technologies at once |
| 5.3 | Failure, recovery, escalation, oversight delay | Failures cost latency, labour, and money | [x] |
| 5.4 | Before and after graph preview | Shows exactly which edges and nodes change | [ ] |

## M6: Finance, Results, History (P0)

Depends on: M5. Spec: FR-018 to FR-021, Pages 4 to 6.

| ID | Task | Acceptance criteria | Status |
|---|---|---|---|
| 6.1 | Cost model and ROI | Matches independently computed fixtures. Undefined and no-payback states handled | [x] |
| 6.2 | Released capacity kept separate from cash savings | Never summed in the same figure | [x] |
| 6.3 | Simulation Builder and input review | All inputs visible before running | [x] |
| 6.4 | Results page with recommendation | Every claim links to a computed output | [x] |
| 6.5 | Simulation History: view, reopen, compare, delete | Re-run from stored config reproduces results | [x] side-by-side compare of any two finished runs |

## M7: P1 differentiators (after every P0 works)

| ID | Task | Depends | Status |
|---|---|---|---|
| 7a | Continuous monitoring and scheduled reconciliation (FR-002) | M1 | [ ] |
| 7b | Monte Carlo intervals, sensitivity, break-even (FR-017, FR-022) | M6 | [x] intervals from 100 runs; seven inputs varied one at a time with interpolated break-even |
| 7c | Chronological backtest and data confidence (FR-023, FR-024) | M4 | [x] held-out check on the last third of history; data confidence rating in every result (7j) |
| 7d | Historical task replay with measured latency (FR-011, FR-012) | M5, G2 | [ ] |
| 7e | Rovo agent "Plaudit Analyst", read-only actions (§5). Built over observations and deployed (development 2.1.0). Still to do: test in Rovo chat with imported data; add simulation-result actions after M6, and update the prompt rule that says no simulation exists | M6 | [~] reads observations and saved simulations, drafts technology profiles; test in Rovo chat, including the confirmation for the draft action |
| 7f | Organizational context from Teamwork Graph: linked teams and size, goals, linked pull requests and deployments | M4 | [x] live per viewer, nothing stored; deployed in 3.0.0; to verify on the demo site with a linked team and goals |
| 7g | Sample history for sites without any, and readiness to simulate explained with counts (FR-006 fallback) | M6 | [x] real import over invented data, labelled in app, runs, and chat; replaced by the next import. Configurable distributions for real but thin history are still to do |
| 7h | Overview redesigned to answer first: summary, readiness and Create simulation, four tiles, sections, details on request (spec §13 Page 1) | M3 | [x] includes existing simulations on the Overview |
| 7i | Dependencies and roles: link targets and parents imported; blocked work, parent items, and roles found in history and simulated; "What else it touches" report | M6 | [x] holds default on only where history respects them |
| 7j | Variance and confidence: SD, 95% t intervals, Wilson intervals, runs for ±5%, and the FR-024 data confidence rating | M6 | [x] closes the data confidence part of 7c |
| 7k | "Describe it": fill the simulation form from a description with Forge LLMs | M5 | [x] Sonnet 5.5 through a forced function call; saved as a draft with AI estimates labelled; major version for the llm module |
| 7l | Confluence pages linked to the project as context for "Describe it" | M4 | [~] titles of pages linked from the 25 newest work items, through Jira remote links; page content would need Confluence scopes and a Confluence install |
| 7m | Lifecycles grouped by tag, request type, work type, or component | M3 | [x] |
| 7n | Work-type-specific times and routes in the model; parent items per part as in history | M6 | [x] baseline within 3% of history on the sample |
| 7o | Calmer pages: first-visit steps, one call to action, answer card first, essentials open and detail in summarised collapsible cards (ADR-030) | M3 | [x] form 2,557 → 1,621 px, result 4,986 → 1,526 px at 1,280 px; nothing removed |
| 7x | Organization tab: teams, goals, and engineering work read on opening, the other projects each team works in, who does the work, and how work connects (ADR-039) | M3 | [x] |
| 7y | Common lifecycles compares groups on one chart (time to finish, where time goes, costliest detour); summary cards with a border (ADR-040) | M3 | [x] |
| 7z | Imports and simulations run steps back to back in one worker, with smaller stored work items; choose Quick, Standard, or Thorough runs (ADR-041) | M5 | [x] |
| 7w | Advanced on the flow charts: full width, break down by work type, request type, component, or tag, the other chart beside the weekly figures, animated (ADR-038) | M3 | [x] |
| 7v | Statistics pages lead with a takeaway and next step; key columns by default, the rest on request; Delete in a More actions menu (ADR-037) | M3 | [x] |
| 7u | Professional pass: one name for work (work items), one line per heading, one primary button, method notes on request, compare shows what differs (ADR-036) | M3 | [x] |
| 7t | Restyle without boxes; arrows on the right; lifecycles one group at a time from a dropdown (ADR-035) | M3 | [x] |
| 7s | Figure audit: credibility fixes, trims, and three tabs (ADR-034) | M3 | [x] |
| 7r | What slows work down: detours from the usual route, costliest first, replacing the list of common routes (ADR-033) | M3 | [x] import again to see it on existing data |
| 7q | Header redesign: actions beside the title, labelled dropdowns on one line; a result's detail opens as pages (ADR-032) | M3 | [x] |
| 7p | Fewer storage reads: raw replications kept apart from the run (ADR-031) | M8 | [x] a watched simulation reads about 1.2 MB instead of 11 MB; 200 replications now finish |
| 8.6 | Demo data, demo test case, and demo guide (docs/codegeist-demo.md) | M8 | [x] record the video from it |

## M8: Hardening and submission (P0)

Depends on: M6. Freeze December 18.

| ID | Task | Status |
|---|---|---|
| 8.1 | Production deploy, sharing enabled, install on a clean second site | [~] production 2.0.0 deployed 2026-11-27 and installed on plaudit.atlassian.net; sharing link for judges still to generate in the developer console |
| 8.2 | Security review: authorization, isolation, prompt injection | [ ] |
| 8.3 | Performance at 5,000 issues | [~] Local synthetic import and 100 paired runs pass via `npm run verify:demo`. Live Forge timing remains open. |
| 8.4 | Judge instructions, description, YouTube video under 5 minutes | [~] [walkthrough, description and recording plan](docs/codegeist-demo.md) prepared. Production link, recording and YouTube upload pending. |
| 8.5 | Devpost submission by December 21, one day early | [ ] |

## P2 stretch (do not start before all P0 items work)

Confluence, Teamwork Graph, Atlassian MCP tools, Marketplace listing, multiple interventions, pilot validation (FR-025).

## Outstanding issues

| # | Issue | Owner |
|---|---|---|
| O1 | A live import completed on one-atlas-cuve.atlassian.net. Its counts still have to be compared with a Jira search | Product lead |
| O10 | Layout was audited by hand in a real browser from 320 to 1440 px with long names and large numbers, on both tabs and every state. Automate this before M6, since new pages can regress | Frontend |
| O9 | Import logs say a step finished but not how many issues were imported or skipped, so a schema mismatch could go unnoticed in the logs. Log counts only, never content | Engineering |
| O2 | The installed Node 24.11.0 is below the Forge CLI minimum. Run `nvm install 24` before using the CLI directly | Product lead |
| O3 | G1 hosting decision | Product lead |
| O4 | Workspace folder name contains a space. Local tools and the Forge bundler work; confirm with `forge deploy` | Engineering |
| O5 | Live Jira response shapes are validated against published schemas only. Confirm on a real site, especially bulk changelog `created` and `accountType` | Engineering |
| O6 | Main UI bundle is 1.3 MB. Split charts before M6 | Frontend |
| O8 | Forge's free monthly allowance is 0.1 GB of KVS writes and 0.1 GB of reads per app, then $1.09 and $0.055 per GB ([pricing](https://developer.atlassian.com/platform/forge/forge-platform-pricing/)). A 5,000-issue import writes about 20 MB. Skip unchanged cases on re-import | Engineering |
| O7 | At 5,000 issues stored data is about 20 MB, near half the per-minute KVS read limit per full scan. Engines must reuse stored results | Engineering |
