# Simulation

Plaudit runs your observed workflow twice, once as it is and once with a proposed technology, and compares the two. Everything runs inside the Forge app; nothing leaves Atlassian.

## How it works

1. **The model** is built at the end of every import from the observed history: routes between statuses, time spent per visit, arrivals by weekday, and how often cases reopen.
2. **Each visit** to a status is split into hands-on work, done by a team of limited size so queues can form, and the rest of the observed time, which needs nobody. With enough people, the simulated time per visit equals the observed time.
3. **The technology** acts on one activity. It does the work, speeds people up, or resolves cases outright. When it fails, a person does the work plus recovery time. A share of its outputs can be checked by a person.
4. **Runs:** each run simulates the chosen number of days after a 14-day warm-up. The baseline and technology scenarios in a run share the same arrivals, routes, and durations, so differences come from the technology, not luck. 100 runs show the spread.
5. **Results:** resolution times, hands-on hours, queues, compliance with the resolution target, operating cost, net benefit, break-even, the share of runs meeting the success criteria, a recommendation, and every assumption labelled measured or assumed.

## How to test it on the demo site

1. Open Plaudit on <https://one-atlas-cuve.atlassian.net> and select **Import again** (365 days). Imports made before version 2.4.0 have no simulation model.
2. Open the **Simulate** tab and select **New simulation**.
3. Leave the defaults, select **Review inputs**, then **Run simulation**. A run of 100 takes seconds to a minute.
4. Check **Does the baseline match history?** If simulated and observed figures differ by more than about 35%, the recommendation will be to gather more evidence. Adjust hands-on minutes or people and run again.

### Sanity checks

Use **Change inputs and run again** for each. They test the engine's logic, so each should behave as described every time.

| Change | Expected result |
|---|---|
| Cases it handles: 0% | Baseline and with technology are identical. Every change shows 0 |
| Same inputs, same seed, run twice | Identical results |
| Cases it gets right: 0% | Hands-on hours rise, technology failures 100% |
| People available: 1 | Longer resolution times and a queue in both scenarios |
| People available: twice the default | Resolution times fall slightly, team busy falls |
| Processing time: 240 min | Resolution time with technology rises |
| Released time that becomes savings: 0% | Net benefit equals minus the technology costs |
| Released time that becomes savings: 100% | Net benefit rises by the value of released hours |
| Workload change: +100% | Backlog and resolution times rise sharply if the team cannot keep up |

### A realistic scenario to show

AI ticket classification acting on the first status where someone works on a request (Triage, if your workflow has it): does the work, handles 70%, gets 85% right, 1 minute each, removes 60% of waiting, people check 10% for 2 minutes, 5 minutes extra on failure. Set the cost of an hour to your real loaded rate, implementation $15,000, $500 a month, $0.10 a case, and savings at 50%. Then compare with savings at 0% to show the difference between released time and cash.

## What it does not do yet

| Missing | Spec | Effect |
|---|---|---|
| Sensitivity analysis and break-even for accuracy | FR-022 | Change inputs and rerun by hand. Break-even is calculated only for the share of time that becomes savings |
| Validation on a held-out period | FR-023 | The baseline is checked against the same history it was built from, which shows fit, not predictive accuracy |
| Working hours | FR-006 | People are available around the clock at the stated team size |
| Several technologies, rerouting, inserted activities | FR-010 | One technology on one activity per simulation |
| AI-drafted technology profiles and benchmark replay | FR-009, FR-011 | Performance figures are entered by hand and labelled assumed |
| Comparing two saved simulations side by side | Page 6 | Open them one at a time |
