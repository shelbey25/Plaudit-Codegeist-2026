# Milestone 1 summary

November 25, 2026. 27 days to the deadline (December 22, 12:00 pm Pacific).

## Outcome

Plaudit is a complete Forge app that imports Jira issues and changelogs, turns them into vendor-neutral workflow events, and shows workflow observations in a React dashboard.

**Deployed to the development environment and installed on a Forge demo site on November 25.** The full `forge lint` passes and Forge reports the app eligible for Runs on Atlassian. No real issues have been imported yet, so live Jira responses are still unverified. See [installation.md](installation.md).

## What works

- Import by period (30, 90, 180, 365 days, or a custom range), 90 by default, with progress, cancel, and restart
- Pagination, rate limits, retries, and repeated or lost queue messages, without duplicates
- Project picker limited to projects the user can see, and administrator-only import and delete
- Observations: transitions, time per status, cycle time, backlog, weekly flow, reopenings, returns
- Data-quality warnings and missing-data report
- No names, emails, summaries, descriptions, or account IDs stored
- Read-only in Jira, no data sent outside Atlassian, two scopes
- Light and dark themes, phone width, and a table behind every chart

## Evidence

| Check | Result |
|---|---|
| Backend tests | 188 pass, 97% of lines covered |
| Frontend tests | 29 pass |
| Deliberately broken logic | 21 of 21 changes caught by tests |
| 600 synthetic issues end to end | Counts match the generator's own totals |
| 5,000 synthetic issues | Completes; slowest step 149 ms, excluding network |
| Forge manifest validator, bundler, full lint, deploy, install | Pass, with a broken manifest as a control |
| Jira operations in Atlassian's OpenAPI document | 8 of 8, none deprecated |
| Production UI in a browser under a strict content policy | Renders; contacts no outside hosts |

Tests use synthetic API responses shaped like Jira's published schemas. No live Jira response has been processed yet.

## Problems found and fixed

- React 19 compiled and built, but crashed on load. Pinned React 18.
- A missing `resolutiondate` would have rejected the whole issue.
- The activity list reread all stored data on each view, which could exceed Forge's read limit on large projects.
- "91 of 90 days" of activity.
- One retry path had no test.

## What remains incomplete

- The first real import, checked against a Jira search
- SLA, request types, worklogs, comments, and issue links
- Live monitoring. The app says it is off
- Bottlenecks, workflow graph, simulation, technology profiles, finance, Rovo
- Demonstration data inside Jira

## Findings that affect the plan

1. **Demo history cannot be backdated.** REST cannot set past timestamps, and public Atlassian tickets report that JSON import does not reliably keep history. Real history must accumulate in real time, so seeding needs to start now.
2. **External hosting is allowed**, and there is no "Runs on Atlassian" prize this year.
3. **Bonus prizes** are Rovo agents, Atlassian MCP, Teamwork Graph, and Marketplace. One submission can win one grand and one bonus prize.

## Next

1. Run the first import on the demo site and compare it with a Jira search.
2. Start **M2, demonstration data**, the same day.
3. Build **M3, workflow reconstruction and Explorer**.

## Product questions

| # | Question | Recommendation |
|---|---|---|
| 1 | Which Jira site and project may we seed with labelled synthetic issues, starting this week? | A new service project on a free developer site |
| 2 | Where should simulation run: in the app, Forge Containers, or Railway? | In the app in TypeScript, checked against SimPy in CI |
| 3 | Is IT support still the story for the Business Teams category? | Customer or HR support fits the category's wording better |
| 4 | Should only project administrators import? Everyone who can view the project sees results | Yes |
| 5 | Should durations use calendar time or working hours? | Calendar time for observations, configurable working hours from M3 |
