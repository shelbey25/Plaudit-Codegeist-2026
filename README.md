# Plaudit

**Test a technology on your real Jira workflow before you buy it.**

A vendor promises their AI tool will speed up your service desk. Plaudit checks that promise against how your team actually works. It rebuilds your workflow from Jira history, then simulates the same workload with and without the tool. Hidden costs are counted: reviewing its output, fixing its mistakes, training people, and slower work while they learn. Freed hours count as savings only when they avoid real spending, such as hiring or overtime.

The answer is a recommendation a support lead can take to a budget meeting: pilot it, revise it, or gather more evidence. It names the assumption that would change the decision, and the pilot result that would confirm it.

Built on [Atlassian Forge](https://developer.atlassian.com/platform/forge/) for **Codegeist 2026**, in the Apps for Business Teams category.

![A simulation result: proceed to a controlled pilot, with first-year net benefit, hours freed, and the break-even accuracy](docs/images/result.png)

## Why I built it

I've worked on two products meant to streamline business operations: an AI receptionist and a real estate platform. On both, I saw people hesitate to adopt new technology because they doubted it would add value rather than add work. Every business operates differently, and a tool that helps one company can create inefficiencies for another. I built Plaudit so a team can measure what a technology would do to its own workflow before investing in it.

## What it shows

Saving time does not always save money. On the included sample service desk, a vendor's AI receptionist cuts the median time to resolve a request by about two hours, yet loses more than $13,000 in its first year. Its $8,000 setup and $900 monthly fee outweigh the spending that the freed time avoids.

An AI drafting assistant that is right 85% of the time earns a controlled pilot. Change only its accuracy to 70% and the same tool loses money in year one, so the recommendation reverses. Plaudit puts the break-even point at about 77%, which becomes the number to test in a pilot.

![Two simulations compared: the only input that changed was accuracy, and the recommendation reversed](docs/images/compare.png)

## Try it

Judges: install Plaudit with the link in the Devpost submission, as a site administrator.

1. Open a test Jira project where you can administer the project, then choose **Plaudit** in the project navigation. Allow access if Jira asks.
2. Select **Load sample history**. Plaudit creates 648 invented work items inside the app, never in Jira, and labels them **Sample history** everywhere.
3. Open **Simulate**. Choose **AI drafting assistant, 85% accuracy**, review the inputs, and select **Run simulation**.
4. Read the recommendation, then open **What the result depends on** to see the break-even accuracy.
5. Go back to **All simulations**, run the **70% accuracy** example, and select **Compare**.
6. Optionally, run the **AI receptionist** vendor offer to see a tool that saves time and still loses money.

The sample needs no AI connection and no real Jira data. The full walkthrough, with the expected figures, is in [docs/codegeist-demo.md](docs/codegeist-demo.md).

## Features

**Understand the workflow.** The Overview, Lifecycles and Organization tabs summarise the imported history:
- where time goes, status by status, and calendar time compared with logged work;
- backlog trends and rework;
- the common routes a work item takes, compared across tags and work types;
- who moves work between statuses. People are counted, never named.

![The Overview tab on the labelled sample history: a summary of where time goes, the backlog, rework and data quality](docs/images/overview.png)

**Simulate a technology.** Describe a tool, or start from an example, and Plaudit runs paired simulations of the same days and arrivals, with and without it. Every input is labelled **Measured**, **Assumed** or **AI estimate**. Each result includes:
- 95% confidence intervals, and the spread across runs;
- a sensitivity analysis showing which input matters most, and where it breaks even;
- a check of the baseline model against a later period of history it never saw;
- effects on blocked work, larger items made of smaller ones, and team roles.

**Decide.** Compare two runs side by side, check pilot accuracy against the break-even point, and copy a plain-text **Decision brief** with the assumptions and a pilot plan.

![What the result depends on: annual net benefit by accuracy, crossing break-even at about 77%](docs/images/sensitivity.png)

**Ask the agent.** *Plaudit Analyst*, a Rovo agent with eight Forge actions, explains the workflow and saved results in chat. It can walk through a flow, propose extra work a tool might add, and save editable drafts. It never changes Jira and never starts a simulation. A person checks each draft and runs it.

**See the organization around the work.** With the viewer's own access, Teamwork Graph shows the teams linked to the project, how many people they have, other projects they work in, and goals the work contributes to.

## How it's built

| Part | Forge feature |
|---|---|
| Jira project page | Custom UI: React 18 with Atlassian Design System components |
| Import and simulation | Resolvers, and two async event queues whose workers run steps back to back within a time budget |
| Storage | Forge hosted key-value storage. People are stored only as pseudonyms, made with a keyed hash and a secret unique to each installation |
| Fill in with AI | Forge LLMs. The description, status names and titles of linked Confluence pages stay on Atlassian |
| Plaudit Analyst | Rovo agent with eight actions. Two of them save drafts inside Plaudit; none writes to Jira |
| Organization context | Teamwork Graph, read as the person viewing, never stored |

Plaudit runs entirely on Atlassian's infrastructure and sends no data anywhere else. Forge reports the app as eligible for the [Runs on Atlassian](https://go.atlassian.com/runs-on-atlassian) program. It reads Jira with read-only scopes. Comment and worklog text is discarded on import; only when and how long is kept. See the [privacy policy](docs/privacy-policy.md).

The simulation is a discrete-event model of the workflow, written in TypeScript and run inside Forge workers. Each run is reproducible from its seed. [docs/simulation.md](docs/simulation.md) explains the model, and [docs/architecture.md](docs/architecture.md) records the design decisions.

### The hard parts

**Modelling a tool the team has never used.** Time saved is only part of the answer. Plaudit also models learning curves, setup costs, error rates, human review, and the extra work that automation can create. Each is an input you can see and change, labelled with where it came from, and the sensitivity analysis shows which ones the decision rests on.

**Fitting the simulation inside Forge.** Up to 500 paired runs must fit within Forge's time and storage limits. The import and simulation workers run steps back to back within a time budget, then hand the rest to the next queue message. Imported events are stored without the fields they can inherit, which makes them about a quarter smaller. Every result stays reproducible from its seed.

## What it can and cannot tell you

Plaudit shows what your history and your assumptions imply. It cannot verify a vendor's accuracy or your real savings. The check against later history tests the baseline model, not the technology. That is why each recommendation ends with what to measure in a pilot. The sample desk and its people are invented, and every screen that uses them says so.

## What's next

My next priority is to check Plaudit's predictions against real rollouts: work with businesses that adopt a tool, compare the projection with what actually happened, and use the difference to improve the model. After that:
- model connected workflows that span several departments;
- read more sources of operational data than Jira history;
- add simulation models for specific industries.

## Run it yourself

Requires Node 24 and the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/).

```bash
npm run install:all   # install backend and frontend dependencies
npm run preview:ui    # the full UI at http://127.0.0.1:5178, on synthetic data, with no Jira needed
npm run verify        # type checks, all tests, and the production build
npm run verify:demo   # the demo scenarios on seven sample dates, and a 5,000-item import and simulation
```

To install it on your own Atlassian site, follow [docs/installation.md](docs/installation.md). A copy you deploy yourself needs its own app ID: run `forge register` in your clone first.

`npm run verify` runs 763 automated tests: 573 for the backend and 190 for the interface. They include an end-to-end import of a synthetic Jira project, checked against the generator's ground truth.

## Repository layout

| Path | Contents |
|---|---|
| [`manifest.yml`](manifest.yml) | Forge modules, scopes and runtime |
| [`src/`](src) | Backend: resolvers, import and simulation workers, Jira client, storage, Rovo actions |
| [`src/simulation/`](src/simulation) | Workflow model, simulation engine, validation, finance and sensitivity |
| [`shared/`](shared) | Schemas and types shared by the backend and the interface, and the sample scenarios |
| [`static/frontend/`](static/frontend) | React Custom UI. `dev/` is the local preview only and is never deployed |
| [`fixtures/`](fixtures) | Synthetic Jira generator for tests and the preview, never deployed |
| [`tests/`](tests) | Unit and integration tests |
| [`docs/`](docs) | [Demo walkthrough](docs/codegeist-demo.md), [installation](docs/installation.md), [simulation](docs/simulation.md), [Rovo agent](docs/rovo-agent.md), [assumptions](docs/assumptions.md), [architecture](docs/architecture.md), [privacy policy](docs/privacy-policy.md) |
