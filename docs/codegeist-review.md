# Plaudit · Codegeist 2026 competition review

December 13, 2026 · [Official rules and judging criteria](https://codegeist2026.devpost.com/rules) · [Existing demo plan](codegeist-demo.md)

**Enter Apps for Business Teams.** Plaudit gives a support lead with one pilot budget a concrete decision. The strongest moment is when a faster service desk still loses money, and the manager can see which assumption would change the decision. Prioritize an installable, reproducible demonstration and evidence from a real workflow.

> This assessment describes the build before the competition improvements. For updated examples, model version 2 calculations, and remaining live checks, use the [current guide](codegeist-demo.md). The older learning estimates below are kept for comparison.

## How Plaudit fares on the five equally weighted criteria

| Criterion | Where it excels | What would improve the entry |
| --- | --- | --- |
| Technological implementation | Forge workers import Jira history and simulate the same workload with and without a proposed tool. Optional AI drafts inputs, while the simulation calculates the result. | Prove the current build works on a second Jira site. Show a real import, check its count and one issue timeline against Jira, then change an input and rerun. |
| Design | Sample labels, progressive disclosure, a recommendation first, and side-by-side comparisons make a complex model readable. | Offer editable example scenarios after loading sample history. Put the success criterion on the review screen. Name runs by tool and accuracy to avoid labels like “Simulation 1 (changed) (changed).” |
| Potential impact | Support managers can separate freed hours from cash savings, account for mistakes and training, and set a pilot threshold. | Show a service lead checking the staffing, accuracy and savings assumptions. Include one authentic observation about a decision they would change. The sample demonstrates a use case. Actual savings remain unverified. |
| Innovation | The combination of Jira workflow evidence, hidden costs, break-even analysis and a pilot decision is distinctive. | Lead with the purchase decision. [Existing Jira tools](https://marketplace.atlassian.com/apps/3709319691/monte-carlo-simulations-capacity-planning-for-scrum-kanban) already offer Monte Carlo forecasts and capacity scenarios. |
| Presentation | The draft gives Dana one budget, two competing proposals and a measurable outcome. | Open with the surprising result, then show why it happens. Replace the opening survey statistics with a decision on screen. Leave time for the live Rovo and Graph evidence. Only the script was assessed. |

## The strongest demonstration

> The receptionist cuts median resolution time by two hours. Our model still puts it about $13,000 in the red in year one. Which tool should Dana pilot, and what would it have to prove?

Use the [scripted inputs](codegeist-demo.md#the-test-case) on the 648-item sample. Run the drafting assistant at 85% accuracy. Select **Change inputs and run again** and change only **Cases it gets right** to 70%. After the second run, open **All simulations → Compare**. Show the approximate 77% break-even point as a target to test in a pilot.

| Scenario | Projected first-year net benefit across seven sample windows | Recommendation in all seven |
| --- | ---: | --- |
| Receptionist at vendor assumptions | −$13,508 to −$13,389 | Revise |
| Drafting assistant at 85% accuracy | +$2,072 to +$2,237 | Pilot |
| Same assistant at 70% accuracy | −$1,857 to −$1,763 | Revise |

These are ranges of simulation averages across seven generated histories, each ending on a different weekday. Each configuration used 100 runs of 30 days, $45 per hour, 50% of released time counted as savings, and positive annual net benefit as the only success criterion. At 75%, the result varied between “Revise” and “Gather evidence.” Use the numbers on the recorded screen. The [automated demo](../tests/integration/demoScenario.test.ts) uses a fixed date and the [app sample](../src/sample/sampleHistory.ts) uses a rolling window.

## What to fix before recording, in order

1. **Protect judge access.** The [tracker](../TASKS.md#m8-hardening-and-submission-p0) records a production install, with sharing and a second-site check still open. Test the actual link as a non-contributor on a clean site. Specify a site admin for installation. To [load the sample](../src/resolvers/handlers.ts), use a project the judge can browse and administer. Include the manual path if AI is unavailable.
2. **Make the video reproducible.** The [manual defaults](../src/simulation/setup.ts) count zero cash savings and use operational goals. My unedited run freed 86 hours a month and showed a $21,233 first-year loss. Keep the conservative defaults for real projects. For the demo, specify **Half** under savings and select only **Annual net benefit is above zero** under **Success, and how it runs**.
3. **Check the financial claims.** Use the three checks below before recording.
4. **Demonstrate both bonus integrations.** Have Plaudit Analyst propose a hidden cost, confirm it, and show the saved draft. Update the [agent description](../manifest.yml) to mention that it can save Plaudit drafts. For Teamwork Graph, show a real linked team or goal informing a staffing assumption or success criterion. Sample issues skip goals and engineering links. The [team-size control](../static/frontend/src/pages/simulation/SimulationForm.tsx) appears when role splitting is off.

### Three claims a judge could question

- **“The front desk is only 5% busy.”** Nine people moved work, and the model assumes three available at once around the clock. The 5% is simulated utilization. Explain the loss by showing that projected cash savings fall short of fees and setup costs.
- **“Hidden costs take the loss from $13,000 to $19,000.”** Adding only the hidden costs to the fixed test's vendor inputs increased the modeled loss from $13,346 to $15,239. The $18,983 scenario also changes coverage, accuracy, review and recovery. Call it a broader stress test.
- **“The first month represents the whole year.”** [Annualizing](../src/simulation/finance.ts) the first month's net repeats the [temporary learning slowdown](../src/simulation/engine.ts) in that stress test. Model the initial month separately from the remaining 11 before quoting the full-year figure. Training is already charged once.

**Submission check.** Target December 21, ahead of the [December 22, 2026, 2 p.m. Central deadline](https://codegeist2026.devpost.com/rules). Include the tested link, setup instructions, public YouTube video under five minutes, Forge explanation, category and bonus write-ups. Target Best Agents and Teamwork Graph. One entry can win one bonus. Skip MCP and be careful with Marketplace submission, which [prevents installation-link sharing for that app](https://developer.atlassian.com/platform/forge/distribute-your-apps/).

**Review scope.** Local type checks, 565 backend tests, 181 frontend tests and the production build passed. I walked through the local sample, ran simulations and compared them. The preview uses stand-ins for Jira and Graph. Production installation, live Rovo, Graph and Forge LLM behavior, the final video and Devpost submission were unverified.
