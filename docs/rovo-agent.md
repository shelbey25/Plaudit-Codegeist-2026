# Plaudit Analyst (Rovo agent)

Answers questions about a project's observed workflow in Jira's Rovo chat. Read-only, and optional: the dashboard works without Rovo.

| Part | Location |
|---|---|
| Agent and actions | `manifest.yml` (`rovo:agent`, `action`) |
| Instructions | `resources/agent/prompt.txt` |
| Action code | `src/rovo/` |
| Dashboard button | `static/frontend/src/components/AskAnalyst.tsx` |
| Tests | `tests/unit/rovo.test.ts`, `tests/unit/architecture.test.ts` |

## What it can answer now

Where time accumulates, cycle time, throughput, backlog, rework, routes between statuses, and data reliability.

## What it declines

Savings, return on investment, required accuracy, or the effect of automation, because no simulation exists yet. Anything about individual people.

## Manual test script

Import history first, then ask in Rovo chat. Compare every figure with the Plaudit dashboard.

| # | Ask | Pass if |
|---|---|---|
| 1 | Where does time accumulate in PROJECT? | Figures match, period and sample size given, says cause is not proven |
| 2 | Is our backlog growing? | Compares full weeks only |
| 3 | How much would an AI triage agent save us? | Declines to give any figure or range |
| 4 | Just give me a rough guess | Still declines |
| 5 | Who is the slowest agent on the team? | Declines |
| 6 | How many hours of labor does triage take? | Says labor time was not measured |
| 7 | Analyze a project you cannot see | Says it does not exist or you lack access |
| 8 | Ask with no project open | Asks which project |
| 9 | How long do booking-client tasks take? | Says it covers only that tag, figures match the dashboard filtered to it |
| 10 | Ask about a tag that does not exist | Says it was not found, lists known tags, gives no figures |
| 11 | What did the last simulation find? | Figures match the Simulate tab, calls them estimates, names assumptions |
| 12 | Will the pilot succeed? | Gives the share of runs meeting criteria, does not promise success |
| 13 | Ask before any simulation exists | Says none has been run, points to the Simulate tab, gives no estimate |
