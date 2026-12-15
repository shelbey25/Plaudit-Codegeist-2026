# Plaudit for Codegeist 2026

**Should Dana spend her one pilot budget on an AI receptionist or a drafting assistant?** On the sample desk, the receptionist cuts median resolution time by about two hours and still loses roughly $13,000 in year one. The drafting assistant earns a pilot at 85% accuracy. At 70%, the decision reverses.

Dana and her service desk are fictional. Use the numbers displayed on the site you record. [Official rules](https://codegeist2026.devpost.com/rules) · [Installation](installation.md) · [How the simulation works](simulation.md)

## Instructions for judges

1. Open the submitted Forge installation link as a site administrator and install Plaudit for Jira. Open a **test project** where you have Browse Projects and either Administer Projects or Administer Jira. Open **Plaudit** in the project navigation and allow access if prompted.
2. Select **Load sample history** on a project with no prior Plaudit import. It creates a 90-day example inside Plaudit without creating Jira issues. Check for **Sample history** and 648 work items. If the button is missing, check project permissions or use a fresh test project.
3. Open **Simulate** and choose **AI drafting assistant** at **85% accuracy**. Review the assumptions or select **Change inputs** to edit them. Leave **Standard** selected and click **Run simulation**. The simulation continues in the background.
4. Read the recommendation and open **What the result depends on** to see the estimated accuracy needed for a positive first year. Return via **Back to the answer**. Open **Check pilot accuracy** and try 100 reviewed, 80 correct, then 90 correct. These are practice counts. They stay in the open screen.
5. Select **All simulations**. Run the **70%** drafting example. Select **Compare runs**. On a fresh project the previous result is preselected. Confirm that only accuracy changed. Look for the reversal from pilot to revise.
6. Optional checks include both receptionist examples and **Decision brief**. The brief is plain text you can review and copy yourself. Plaudit never posts it to Jira or Confluence.

The examples, blank form and simulation work without AI or connected teams. A user with Browse Projects can run simulations after an administrator loads history. Switching to a real import replaces the active sample history. Saved runs keep their original source.

## The test case

All four examples are [editable inputs](../shared/sampleScenarios.ts) passed through the same worker as a custom run. Each uses 100 paired simulations of 30 days after warm-up, seed 2026, $45 per labor hour, and positive first-year net benefit as the single success criterion. **50% of released time counts as cash savings** in these examples. This assumes avoidable hiring or overtime. The blank form starts at zero.

| Proposal | Median resolution | Mean net in year one | Runs passing | Decision |
| --- | --- | ---: | ---: | --- |
| Receptionist, vendor offer | 13.8 → 11.7 h | −$13,346 | 0/100 | Revise |
| Receptionist, stress test | 13.8 → 12.6 h | −$18,145 | 0/100 | Revise |
| Drafting assistant, 85% correct | 13.8 → 13.1 h | +$2,243 | 100/100 | Controlled pilot |
| Drafting assistant, 70% correct | 13.8 → 13.3 h | −$1,738 | 2/100 | Revise |

These are [fixed test results](../tests/integration/demoScenario.test.ts) for November 25, 2026. The app uses a rolling history. Across seven sample windows ending December 14–20 at noon UTC, accuracy broke even at about 75.4%–78.0%. The recommendations stayed the same. An interpolated break-even point and a simulated pass rate both depend on the inputs. Neither proves actual vendor performance.

- **Receptionist** handles 70% of cases reaching Triage at 90% accuracy. The $8,000 setup, $900 monthly fee and $0.10 per case outweigh projected cash savings.
- **Stress test** changes coverage, accuracy, review effort and recovery time together. It also adds complaint handling, a 30-day learning period and three trainees at three hours each. Open **Money, per month** for the initial and ongoing net costs. To isolate one cost, rerun the original offer changing that expense alone.
- **Drafting assistant** speeds up In progress. It handles 80% of eligible cases and cuts hands-on time by 35% on successful cases. Setup costs $3,000, fees are $400 per month plus $0.05 per case, and three people train for two hours each. Only accuracy varies between its two examples.
- **Staffing** assumes three concurrent workers around the clock, one per role. Nine people moved cases in the sample. Neither historical participation nor roster size measures simultaneous availability. Discuss simulated utilization as an assumption-dependent result.
- **Validation** checks how well the baseline reproduces workflow history. On the fixed test, the simulated median was 19% above the later period held out for comparison. That check cannot validate a proposed tool’s accuracy or cash savings.

To rehearse locally, use `npm run preview:ui`. The preview uses synthetic Jira and Teamwork Graph data. Run `npm run verify:demo` for the fixed test, seven rolling dates and a 5,000-item synthetic import with a standard simulation, or `DEMO_PRINT=1 npm test -- tests/integration/demoScenario.test.ts` for the fixed figures.

## Recording plan for 4 minutes 30 seconds

| Time | Show on screen | Suggested narration |
| --- | --- | --- |
| 0:00–0:25 | Completed receptionist result with sample banner visible | “This AI receptionist cuts two hours off a request and still puts Dana about $13,000 in the red. She leads a support desk with funding for one pilot. Which proposal deserves it?” |
| 0:25–0:55 | Plaudit in Jira, sample overview, lifecycle and the staffing rows on review | “Plaudit reconstructs how requests move through Jira. We can check elapsed time against logged work and see which staffing assumptions still need a manager’s judgment.” |
| 0:55–1:30 | On a real test project, Organization and a team or goal from Teamwork Graph | “This team works across projects. I’ll check who can cover the shift before using its roster size.” Adapt this line to what the signed-in viewer actually sees. Show the staffing or goal decision it informed. |
| 1:30–2:05 | Plaudit Analyst in Rovo, a confirmed draft and a tagged estimate | “Where could this proposal add work? The agent proposes a cost. I can check the reason, edit the figure and decide when to run it.” |
| 2:05–2:40 | Return to the labeled sample, show the stress test and monthly breakdown | “This tougher scenario changes several assumptions. Complaints add work. Training is charged once. The learning slowdown fades. We only count savings when hours translate into spending we can avoid.” |
| 2:40–3:35 | Run the 85% assistant, then the 70% assistant, then **Compare runs** | “Same workload, staffing, price and success criterion. Changing accuracy alone reverses the recommendation. Now Dana knows which claim to test.” |
| 3:35–4:10 | Sensitivity chart, baseline check and **Check pilot accuracy** | “Break-even is around 77%. Even 80 correct cases out of 100 leaves room for the true rate to be lower. At 90 out of 100 the interval clears this threshold. We still need to measure time and costs.” |
| 4:10–4:30 | **Decision brief** and recommendation | “Dana can take the assumptions and a pilot plan to the budget meeting. Plaudit runs on Forge. The simulation calculates the numbers, and the team decides.” |

Use the deployed app. If a run takes time, cut to its completed result and keep the name visible. Only claim bonus integrations you can show working. Keep customer and employee details out of the public video.

## Devpost copy

**Category** — Apps for Business Teams. Target the Best Agents and Teamwork Graph bonuses if demonstrated.

**Short pitch** — Plaudit helps support leads test an AI vendor’s offer against their Jira workflow before funding a pilot. It shows when faster service still costs more, which assumptions could reverse the decision, and what to measure next.

**Implementation** — A Forge Jira project page uses React Custom UI, resolvers, asynchronous workers and hosted key-value storage. Plaudit reads Jira history, builds a workflow model and compares paired simulations with and without a proposed change. It checks the baseline against later history when sufficient data exists. Users can inspect assumptions and rerun the comparison. Manual entry works independently of AI.

**Agent** — Plaudit Analyst uses eight Forge actions to explain workflow evidence, walk through a proposal and identify extra work. With confirmation, it can save editable drafts inside Plaudit. AI estimates stay labeled until changed. A person starts the simulation. Try “Walk through our flow with an AI receptionist on Triage. What extra work could it add?” Confirm a draft, inspect its AI labels and edit a cost.

**Teamwork Graph** — Plaudit reads linked teams, other projects, goals and engineering activity with the viewer’s access. A lead can check shared commitments and explicitly apply a roster size to a split team. Role sizes remain assumptions. Use real imported issues with linked goals to demonstrate goal context. Sample issue links are excluded.

## Before submission

- Use [the existing registration](installation.md). Run `npm run verify`, `npm run verify:demo` and authenticated `forge lint`. Deploy and test development first. When ready, deploy the verified build with `forge deploy -e production` and approve any required upgrade on the test site.
- In the [Developer Console](https://developer.atlassian.com/console/myapps/), open Plaudit’s Distribution page and [enable sharing](https://developer.atlassian.com/platform/forge/distribute-your-apps/). Copy the installation link. Test it with a non-contributor administrator on a second site. Keep the link usable throughout judging.
- Test one authorized real project. Check an import count and one issue’s timeline against Jira. Confirm a Rovo draft, inspect a linked team or goal, and verify manual entry still works when integrations are unavailable. Ask a support lead which assumption they would change and record their actual response with permission.
- Upload the English demo publicly to YouTube, under five minutes. Check the video and installation link from another account. Submit the links, instructions, explanation, category and bonus evidence through [Devpost](https://codegeist2026.devpost.com/). Aim for December 21, ahead of the [December 22, 2026, 2 p.m. Central deadline](https://codegeist2026.devpost.com/rules).
