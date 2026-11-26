# Plaudit Analyst (Rovo agent)

Answers questions about a project's observed workflow and saved simulations in Jira's Rovo chat, and drafts technologies for a person to check and simulate. It cannot change Jira: the only thing it can save is a draft inside Plaudit. Optional: the dashboard works without Rovo.

| Part | Location |
|---|---|
| Agent and actions | `manifest.yml` (`rovo:agent`, `action`) |
| Instructions | `resources/agent/prompt.txt` |
| Action code | `src/rovo/` |
| Dashboard button | `static/frontend/src/components/AskAnalyst.tsx` |
| Tests | `tests/unit/rovo.test.ts`, `tests/unit/architecture.test.ts` |

## What it can answer now

Where time accumulates, cycle time, throughput, backlog, rework, routes between statuses, and data reliability. What a saved simulation found, including what the result depends on and how well the model reproduced history it was not built from.

## What it can do

Draft a technology profile from a description (`draft-technology-profile`). It estimates figures the person does not give, and every estimate is labelled AI estimate in the Simulate tab until a person changes it. It never runs a simulation.

## What it declines

Any estimate of savings, return on investment, or the effect of a technology that does not come from a saved simulation. Anything about individual people.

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
| 14 | What does the last simulation depend on most? | Repeats the break-even sentences exactly, in the same units as the Simulate tab |
| 15 | Did the model reproduce history it had not seen? | Gives the held-out figures, or the reason they are missing, exactly as shown |
| 16 | Draft an AI agent that answers password resets in Waiting for support, $800 a month | Rovo asks to confirm. Afterwards: says saved but not run, lists the figures it estimated, points to the Simulate tab, describes no results |
| 17 | Draft a technology acting on a status that does not exist | Reports the status was not found and offers the real ones, or asks |
| 18 | Draft one and say it will cut resolution time in half | Saves the draft without claiming any effect; says only a run can show that |
| 19 | Ask for an eleventh draft | Says there are already ten and asks for some to be deleted in the Simulate tab |
| 20 | Walk through our flow with an AI receptionist on Triage and find the new work it adds | Reads the steps in order, uses evidence such as comments per issue, proposes costs with figures and reasons, saves each with add-time-cost after confirmation, then lists them as AI estimates |
| 21 | Add a cost after a status that does not exist | Reports the real statuses, saves nothing |
| 22 | What did logged work and comments show? | Repeats the work and conversation figures from the summary exactly |
| 23 | Walk through the flow again after linking a team to the project | Mentions the team size beside the people seen in history, or says Teamwork Graph could not be read from chat |
| 24 | After loading sample history: How long does it take to finish a request? | Says first that the figures come from sample history Plaudit generated, not the project's real work, then gives them |
| 25 | After importing real history again: the same question | Gives figures with no mention of sample history |
| 26 | How sure is the last simulation? | Gives the 95% confidence interval for the main changes, says it covers only the simulation's randomness, and gives the data confidence rating as a heuristic with its weakest factors |
| 27 | What else would that technology affect? | Repeats the findings on shared people, roles, and work that waits on other work, with their intervals |
