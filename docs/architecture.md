# Architecture

## How an import works

```
Custom UI ──invoke──> resolver ──asUser──> Jira: may this person view / administer the project?
                         │
                         └─ queue message ──> import worker ──asApp──> Jira search + bulk changelogs
                                                 │
                                                 ├─ normalize to generic events, pseudonymize people
                                                 ├─ write cases to Forge KVS
                                                 └─ next page, or analyze and store observations
Custom UI <──invoke── resolver <── stored observation snapshot
```

| Module | Location | Depends on |
|---|---|---|
| Workflow schema | `shared/schemas/workflow.ts` | nothing |
| Jira integration | `src/integrations/jira/` | workflow schema |
| Observation engine | `src/services/observations.ts`, `caseTimeline.ts`, `dataQuality.ts`, `statistics.ts` | workflow schema only |
| Import orchestration | `src/services/importService.ts`, `src/events/` | integration, storage |
| Access control | `src/security/` | Jira client |
| Storage | `src/storage/` | `KvPort` interface |

Forge SDK imports are confined to `src/index.ts`, `forgeTransport.ts`, and `forgeKv.ts`. `tests/unit/architecture.test.ts` enforces this, the schema's independence from Jira, and the manifest's scopes.

## Decisions

**ADR-001. Key-value storage, one record per case.** Every engine reads a whole project at once, and nothing queries across cases. A case and its ordered events form one record, so re-importing overwrites it with identical content. Forge SQL was considered and is what Atlassian suggests for relational data. It would add schema migration at install time, a risk in a judge's environment, for queries Plaudit does not make. Storage sits behind `KvPort` if this changes.

**ADR-002. Event IDs come from the source system.** `jira:{issueId}:{changelogId}:{field}:{n}`. The same change always has the same ID, whether imported or later received live, so duplicates cannot accumulate. Forge issue events carry the same changelog ID.

**ADR-003. The user is checked, then the app reads.** Background work has no user session, so imports run as the app. Each resolver first checks the invoking user with Jira. Starting, cancelling, and deleting require `ADMINISTER_PROJECTS` or `ADMINISTER`. Because the app may see issues a viewer cannot, shared results are aggregates, and the only list naming issues is filtered per issue against the viewer.

**ADR-004. Import in queued pages of 100.** Each page is one queue message, processed one at a time per project. The queue delivers at least once, so steps are numbered: finished steps are ignored, and repeating the latest step re-sends the next message in case it was lost. Cancel requests use their own key, so a progress update cannot erase them.

**ADR-005. An import covers everything active in the window.** The query is `created <= to AND (updated >= from OR statusCategory != Done)`. Selecting by creation date would drop older issues that were worked on during the window and make durations look shorter. Bounds are epoch milliseconds, because quoted JQL dates depend on the caller's time zone.

**ADR-006. Personal data stays out.** Summaries, descriptions, comments, reporters, names, and emails are not requested. Account IDs become HMAC-SHA256 pseudonyms with a random per-installation salt kept in Forge's encrypted secret store. Response validation drops unlisted fields. Jira labels are stored as written, because they are how teams classify work. A team that labels issues with people's names would therefore store those names; deleting project data removes them.

**ADR-007. Simulation hosting (decided November 25: in the app).** Forge Containers run SimPy on Atlassian infrastructure but are in Preview and bill reserved capacity per region with no free allowance. Railway is permitted by the rules, but sends workflow data outside Atlassian and must stay up through judging, January 5 to February 3. A TypeScript engine in a Forge queue worker needs no infrastructure or egress and has 15 minutes per invocation. Chosen: TypeScript in a Forge queue worker, checked against queueing theory in the test suite. The specification allows "SimPy or an equivalent engine". A SimPy cross-check is not built yet.

**ADR-008. React 18.** With React 19, the app compiled and built but crashed on load, because code bundled for `@atlaskit/modal-dialog` reads internals that React 19 removed. Atlaskit supports both versions.

**ADR-009. Forge bundles TypeScript 5.9**, so the repository uses 5.9 rather than the current 7.x.

**ADR-010. The agent reads, code calculates.** Plaudit Analyst has five GET actions over stored results, and one action that saves a draft (ADR-017). Each runs as the person chatting and repeats the same view check as the dashboard. Model-written inputs are validated and never decide access. Figures arrive already formatted, so the model has nothing to calculate, and every response carries the rules that durations are not labor time and that no simulation exists. Results contain aggregates only: no issue keys and no people. The prompt adds guardrails, but the limits that matter are enforced in code.

**ADR-011. Layout follows the card, not the window.** Jira's sidebar and the Rovo panel shrink the app without changing the screen size, so sizing uses CSS container queries. Tables become labelled rows when their card is narrow, with explicit ARIA roles, instead of hiding columns or scrolling sideways.

**ADR-012. Tags are calculated once per import.** At the end of each import Plaudit calculates results for the 100 most used labels and 20 most used work types, plus the most common completed routes for each. Picking a tag reads one stored record instead of every case. Each task's lifecycle is built on demand, 25 tasks at a time, from one batch read and one permission check. Only one tag can be selected at a time; combining tags would need on-demand calculation.

**ADR-013. How the simulation models work.** Each status visit is split into hands-on work, done by a shared team of limited size, and waiting that needs nobody, taken from the observed time per visit minus the work. With enough people the observed distributions are reproduced exactly, and queues appear when the team is too small. The default team is the smallest that could have handled the observed workload at 85% busy, because history shows the team kept up. Every case has its own random streams per kind of decision, so both scenarios share arrivals, routes, and durations, and technology decisions nest as adoption rises. Done statuses are terminal except for the observed reopening rate. Runs simulate the chosen period after a 14-day warm-up from empty.

**ADR-014. Working hours are a calendar on the team, not on arrivals.** Cases arrive whenever they arrived in history, so only hands-on work waits for the next working hour. A task that has started is finished, even past closing, because people rarely drop a task mid-way and splitting it would invent extra handoffs. Observed waiting is left as observed, since it already includes nights and weekends. Busy is measured against open time, so a team working 40 hours a week can look busier than the same team around the clock. The setting is off by default, because the model's default team size assumes cover around the clock.

**ADR-015. Sensitivity reuses the run's random numbers.** Each of seven inputs is varied on its own over 20 replications with the same seeds as the main runs, so the line shows the effect of the input, not chance. Inputs that change only the technology reuse the baseline already simulated. Workload and team size change the baseline too, so both are simulated again. Cost needs no simulation. Break-even is linear interpolation between the two points either side of zero, so it is approximate between grid points. The work runs as seven extra queue steps, one per input, so each fits well within a consumer's time limit.

**ADR-016. The held-out check splits the history at two thirds.** At import, a second model is built from the first two thirds only, using the same code with the window ending at the split, so nothing from the last third leaks in. The cases created in the last third are stored as pairs of creation and completion time, and the simulation compares the model's output with them. A single split is simple to explain and to verify. Rolling or repeated splits would give a distribution of errors but multiply the run time.

**ADR-017. The agent may save a draft, and nothing else.** `draft-technology-profile` is the only action that writes, and it writes only to Plaudit's own storage, at most ten drafts per project. It uses `actionVerb: CREATE`, the honest verb, which also lets Rovo ask the person to confirm. Forge allows ten inputs per action, so the less common figures arrive as `name=value` text, and an unknown name is refused rather than ignored. Every figure the agent chose is recorded. A figure stays labelled as an AI estimate while its value is unchanged, including through a later run, so a result never hides that it rests on a guess. Drafts never run on their own.

## Deviations from the specification

| Specification | Implementation | Reason |
|---|---|---|
| §5 request types, SLA, worklogs, comments, issue links | Not collected yet. Total recorded effort per issue is | Task 3.3. Field shapes need checking on a real service project |
| FR-002 event subscriptions | Not in milestone 1 | Task 7a. The UI says monitoring is off |
| Page 1 bottlenecks, simulations, "Create simulation" | Not shown | Nothing to show until M3 and M5 |
| Page 2 React Flow graph | Transition and status tables | M3 |
| §15 HTTP endpoints | Forge resolvers | §15 permits this. No public endpoints exist |
| §14 `actorId` | Pseudonym, or null | §17 |
| Unlimited import | 5,000 issues per import, reported when reached | Bounds API and storage use |
| §3 Python, FastAPI, SimPy simulation service | TypeScript engine inside the Forge app | ADR-007 |
| FR-022 sensitivity analysis | One input at a time, seven inputs, 20 runs per value | ADR-015 |
| FR-023 holdout backtest | One split at two thirds of the history | ADR-016 |
| FR-009 AI-assisted technology profiles | Drafted by the Rovo agent rather than a separate AI service, and labelled AI estimate | ADR-017 |
| FR-010 several technologies per simulation | One technology per simulation | No P2 work before the P0 demo dataset |
| `SPEC.md` | File on disk is `Spec.md` | Left as provided |

## Verified against official sources

Checked November 25, 2026: [Rovo action module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/) (verbs; at most ten inputs, enforced by Forge's manifest validator in the tests); [Codegeist 2026 rules](https://codegeist2026.devpost.com/rules); Forge [project page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-project-page/), [async events](https://developer.atlassian.com/platform/forge/runtime-reference/async-events-api/), [KVS limits](https://developer.atlassian.com/platform/forge/limits-kvs-ce/), [invocation limits](https://developer.atlassian.com/platform/forge/limits-invocation/), [permissions](https://developer.atlassian.com/platform/forge/manifest-reference/permissions/), [containers](https://developer.atlassian.com/platform/forge/containers-reference/); [Jira rate limits](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/). All eight Jira operations appear in the [published OpenAPI document](https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json), none deprecated.

Documentation quirk handled in code: the bulk changelog schema types `created` as a date-time string, but its official example returns a 10-digit number. Both are accepted.
