# Simulation

Plaudit runs your observed workflow twice, once as it is and once with a proposed technology, and compares the two. Everything runs inside the Forge app; nothing leaves Atlassian.

## Try a decision in the sample project

Load sample history in a fresh project you administer. In **Simulate**, select an example, review all assumptions and choose **Run simulation**. Try both drafting assistant examples and select **Compare runs**. You can change any input. The examples count 50% of released time as cash savings. The blank form starts at zero. See the [recording and judge guide](codegeist-demo.md) for the exact inputs.

**Decision brief** assembles a copyable summary from the saved run. **Check pilot accuracy** appears when the model finds a break-even point above which accuracy supports a positive first year and some released time counts as savings. Enter the number of independently reviewed cases and the number correct before correction. The 95% Wilson interval covers sampling uncertainty in accuracy alone. Counts stay local and clear when you leave the detail screen. The check never changes a stored verdict.

## Financial projections

Monthly figures normalize the simulated period to 30 days. Multiply the change in hands-on hours by the hourly cost and the chosen savings share, then deduct subscription and usage charges. First-year net benefit adds twelve monthly net flows and deducts implementation and training once. Each training cost uses its own trainee count. If omitted, it uses concurrent staffing for compatibility with earlier drafts.

Model version 2 estimates each temporary slowdown separately. For the same volume and mix of cases each month, it scales the measured extra time by the area under the linear learning curve for that month, then applies the lasting rate. Other costs, queue behavior and case volume remain as simulated. The annual projection does not simulate a second year of changing workloads. Payback interpolates the month when the initial costs are recovered. Older saved simulations keep their original estimates. Comparisons flag different model versions and imports.

## How it works

1. **The model** is built at the end of every import from the observed history: routes between statuses, time spent per visit, arrivals by weekday, and how often cases reopen.
2. **Each visit** to a status is split into hands-on work, done by a team of limited size so queues can form, and the rest of the observed time, which needs nobody. With enough people, the simulated time per visit equals the observed time.
3. **The technology** acts on one activity. It does the work, speeds people up, or resolves cases outright. When it fails, a person does the work plus recovery time. A share of its outputs can be checked by a person.
4. **Runs:** each run simulates the chosen number of days after a 14-day warm-up. The baseline and technology scenarios in a run share the same arrivals, routes, and durations, so differences come from the technology, not luck. Choose how many runs just before running: Quick (30) for a first look, Standard (100), or Thorough (500), which pins the averages down about twice as closely as Standard.
5. **Working hours (optional):** people can be set to work only on chosen days and hours, in a chosen UTC offset. Cases still arrive at any time, as observed. Hands-on work waits for the next working hour, and a task already started is finished even if the day ends. Team busy is measured against working hours only. Observed times already include nights and weekends, so turning working hours on usually makes the baseline slower than history. **Does the baseline match history?** shows by how much. Use it to compare schedules with each other rather than to reproduce history.
6. **Results:** resolution times, hands-on hours, queues when they change, compliance with the resolution target, net benefit, break-even, the share of runs meeting the success criteria, a recommendation, and every assumption labelled measured, assumed, or AI estimate.
7. **What the result depends on (sensitivity):** after the main runs, seven inputs are each varied on their own while the rest stay as entered: cases it gets right, cases it handles, processing time, outputs a person checks, technology costs, workload change, and people. Each value uses the first 20 runs with the same random arrivals, so differences come from the input. Where annual net benefit rises above zero, the break-even value is interpolated and stated in a sentence. The chart switches between annual net benefit and median resolution time. With the default of 0% released time counted as savings, net benefit is only the technology's cost and can never turn positive, so the card says so and starts with resolution time.
8. **Against history it was not built from (held-out check):** at import, Plaudit also builds a second model from the first two thirds of the history only. After the main runs, that model is run over the last third and compared with what happened: median resolution time, resolved per day, open at the end, and resolved within target. The recommendation trusts this error over the in-sample one when it exists. It needs at least 42 days of history and 20 cases created in the last third.
9. **Drafts from the agent:** Plaudit Analyst can turn a description of a technology into a draft. Every figure it chose is tagged AI estimate on the form. Changing a figure removes its tag; figures left unchanged stay tagged in the results, including when a run is changed and run again. A draft runs only when a person runs it, then moves to Simulations.
10. **Compare:** any two finished simulations can be set side by side, with every input marked Same or Changed and the outcomes' differences shown as second minus first.

11. **New time it adds:** slower work while people learn a new tool, new steps such as handling complaints about an AI receptionist, and training. Each is included in every result, and the results list how many hands-on hours a month each added. Plaudit Analyst can propose them by walking through the workflow step by step.
12. **Measured hands-on time:** when at least 30% of cases log work in Jira, minutes per visit for each status come from the worklogs and are tagged Measured on the form.

## How to test it on the demo site

1. Open Plaudit on your test site and import a period with enough completed visits to model. For the held-out check use at least 42 days with 20 cases created in the last third.
2. On the Overview, select **Test a technology**, then **Start from a blank form**.
3. Leave the defaults, select **Review inputs**, then **Run simulation**. A run of 100 takes seconds to a minute.
4. Read the answer at the top of the result, then open **Does the baseline match history?** If simulated and observed figures differ by more than about 35%, the recommendation will be to gather more evidence. Adjust hands-on minutes or people and run again.

### When it says there is not enough history

Simulation times each step from the moment a work item enters a status to the moment it leaves, both inside the imported period, and needs at least five such steps. The Overview's summary and the Simulate tab say how many were found and why that is not enough, before any form is filled in.

A site created recently has no history to find: Jira cannot backdate status changes, and the demo site was created on November 25, 2026. Two ways forward:

1. **Load sample history.** An administrator selects **Load sample history** on the Overview's summary, on the Simulate tab, or on the page shown before any import. It loads 90 days of an invented client services desk through the real import in a few seconds. A banner, the Source in **About this data**, and every agent answer say it is sample history. Issue keys start with SAMPLE and do not link to Jira. Importing real history later replaces it.
2. **Build real history.** Move work items through their statuses over days or weeks, then import again. Each import logs its counts (issues, status changes, steps timed), which `forge logs` shows without any content.

### Sanity checks

Use **Change inputs and run again** for each. They test the engine's logic, so each should behave as described every time.

| Change | Expected result |
|---|---|
| Cases it handles: 0% | Baseline and with technology are identical. Every change shows 0 |
| Same inputs, same seed, run twice | Identical results |
| Cases it gets right: 0% | Hands-on hours rise, because every case it handles goes back to a person |
| People available: 1 | Longer resolution times and a queue in both scenarios |
| People available: twice the default | Resolution times fall slightly, team busy falls |
| Processing time: 240 min | Resolution time with technology rises |
| Released time that becomes savings: 0% | Net benefit equals minus the technology costs |
| Released time that becomes savings: 100% | Net benefit rises by the value of released hours |
| Workload change: +100% | Backlog and resolution times rise sharply if the team cannot keep up |
| Working hours on, Mon to Fri 09:00 to 17:00 | Resolution times rise in both scenarios, because work waits overnight and at weekends. Team busy rises, because it is measured against 40 hours a week instead of 168. The form asks for more people |
| Working hours on, then untick every day | The form refuses to continue: choose at least one working day |
| After a run, open **What the result depends on** and pick **Cases it gets right** | The line rises from left to right. If it crosses the dashed break-even line, the sentence names the share where the first year turns positive. Setting Cases it gets right to that value and running again gives an annual net benefit near $0 |
| Pick **Technology costs** | 0% shows the benefit with free technology. The line falls as costs rise |
| Import 30 days, then run | The held-out section says the history is too short to split |
| **Compare** two runs that differ only in Cases it handles | Outcomes first, then only that input, marked Changed. **Show all inputs** lists the rest as Same |

### A realistic scenario to show

AI ticket classification acting on the first status where someone works on a request (Triage, if your workflow has it): does the work, handles 70%, gets 85% right, 1 minute each, removes 60% of waiting, people check 10% for 2 minutes, 5 minutes extra on failure. Set the cost of an hour to your real loaded rate, implementation $15,000, $500 a month, $0.10 a case, and savings at 50%. Then compare with savings at 0% to show the difference between released time and cash.

### Working hours, sensitivity, and the held-out check

1. Select **Start from a blank form**. Under **Fine-tune**, open **Team and workload** and tick **People work only during working hours**. Leave Mon to Fri, 09:00 to 17:00, and set **Hours from UTC** to your team's offset, for example -5 for New York in winter. The people label changes to **People working during working hours** and its hint gives the smallest team the workload needs in those hours.
2. Run it. Under **Assumptions**, the team row reads "People working during working hours: 2, Mon to Fri, 09:00 to 17:00 UTC-5".
3. Scroll to **What the result depends on**. Each of the seven inputs has a sentence on the left. Pick one to see its chart, and switch between **Annual net benefit** and **Median resolution time** above it. On the money chart the dashed line is break-even; on both, the solid vertical line is your input. **View as table** shows the same figures. To see real break-even values, set **Released time that becomes savings** above 0%, for example 50%, before running.
4. In **Does the baseline match history?**, the section **Against history it was not built from** gives observed and simulated figures for the last third of the history.

### Drafting a technology with Plaudit Analyst

1. On the Plaudit page, select **Ask Plaudit Analyst** and type, for example: "Draft an AI agent that answers password reset requests in Waiting for support. It costs $800 a month."
2. Rovo should ask you to confirm the draft action, because it saves something. Confirm it. The agent should say the draft is saved but not run, and list the figures it estimated.
3. Open the **Simulate** tab. Under **AI drafts**, select **Edit**. Each draft says where it was made: Rovo, or Fill in with AI. To discard a draft instead, select **Delete draft** at the bottom of the form. The banner shows the description, and each estimated figure carries an **AI estimate** tag. Change one figure: its tag disappears and the count in the banner falls.
4. Run it. The result opens with **N figures are unchanged AI estimates**, and the matching rows under **Assumptions** are tagged AI estimate. The draft has moved to Simulations.
5. Select **Change inputs and run again** and run it: the unchanged estimates stay tagged.

If the agent says nothing after you confirm, open the Simulate tab anyway; the draft is saved. Older community reports describe Rovo hiding replies from actions that create things.

### New time it adds

1. **Start from a blank form** → under **Fine-tune**, open **New time it adds** and select **Add a new step**. Set it to follow the activity the technology acts on, for **Cases where it failed**, 40%, 20 minutes, 4 hours of waiting. Select **Add training** and set 4 hours per person.
2. Review: each appears as a **New time:** row. Run it.
3. In the results, **New time it adds** lists the hands-on hours a month each one added. **Money, per month** shows **Training, once**. The recommendation says how many hours the new time adds.
4. In Rovo, ask: "Walk through our flow with an AI receptionist on Triage and find the new work it adds." The agent should read the steps in order, propose costs with reasons, and save each with a confirmation. Open the draft: each cost is tagged AI estimate with the agent's reason.

### The Organization tab

The tab sits between Lifecycles and Simulate and always covers the whole project, whatever the filter.

1. It opens with a Summary, laid out like the Overview's: a headline on how many people moved work and in how many groups, then findings on who works across every status and how well each status is covered, and a next step.
2. **Linked teams, goals, and engineering work** reads Atlassian's Teamwork Graph as you when the tab first opens, with no button, and keeps it for the rest of the visit; **Refresh** reads it again. It shows only teams and goals you can see, and nothing is stored.
3. With a team linked to the project in Jira, it lists the team, its size, and the other Jira projects the team works in, so you can see when only part of its time goes to this one. It sets the team's size beside the people seen moving work items and the team the simulation assumes. With none linked, it says team size remains an assumption. To link one, open the Jira project's settings, or the team's page in Atlassian, and connect the team to the project.
4. Goals appear when recent work items are linked to goals in Atlassian Goals. Pull requests and deployments appear when a development tool is connected to Jira. Neither is looked up for sample history, whose work items are invented.
5. **Who does the work** lists the groups of people history shows, by the statuses they move work out of (the same Group A, Group B, and Shared the simulation can split the team into), and how many people moved work out of each status. A status only one person covers is marked **One person**.
6. **How work connects** shows the share of work items linked to others, part of a larger item, or waiting on other work, how often the assignee changes, and the link types, with duplicates called out.
7. In a new simulation, open **Team and workload**. Choose **Check the team size in Atlassian** if needed. Review other project commitments before selecting **Use**. The linked count scales active roles proportionally and is tagged From Atlassian. Simultaneous coverage and the role split are still assumptions. Editing the total or individual role sizes clears that source tag. Linked goals appear above the success criteria.

Teamwork Graph is in Preview. If it cannot be read, the rest of the tab and of Plaudit is unaffected.

### Test a technology: describe it

The Simulate tab opens on **Test a technology**, which takes a description in your own words, or what a vendor says, and **Fill in with AI** opens the form with every figure filled in. Figures the AI chose are tagged AI estimate until you change them; a note above the form lists anything it left out and the Confluence pages it read. It also reads, every time, the titles of Confluence pages linked to your 25 newest work items, as you can see them.

It fills in inputs only. It never predicts results, and nothing runs until you review and run it. Each fill uses Forge LLMs, billed to the app's Forge account at about one cent.

To test it: describe "an AI receptionist that answers calls and books appointments, about $900 a month", fill it in, and check that Triage is the activity, that new time such as complaints appears under **New time it adds** (opened, because the AI proposed it), and that the figures are tagged.

### Roles and work that waits on other work

Under **Team and workload**, Plaudit shows what history revealed:

- **Roles.** Groups of people who move work out of different statuses, such as a front desk and a back office, plus anyone who works across them. With **Split the team into the roles found in history** on, each group does only its own statuses. Change any group's size; the team total follows.
- **Blocked work** and **larger items with parts.** Each can be held until what it waits on closes. They are on only where history shows the waiting really happened, which the hint states.

After a run, **What else it touches** lists what the change could interfere with: the people who share the step it changes and what they gain or lose in hands-on hours and busy time, and how much sooner or later blocked work and larger items close. Each figure has a 95% confidence interval.

To test it: load sample history, create a simulation on **Triage**, and run it. The front desk should get time back, the back office should barely change, and blocked work should close sooner. Then switch roles off and run again: the role figures become a split of one shared team, and **Compare** shows the difference.

### How sure the results are

**How sure these results are** gives, for each main change: the average, its 95% confidence interval, the standard deviation, the range of 90% of runs, and the share of runs where it improved, with its own interval. **Variance and standard error** adds the variance, the standard error, and how many runs would pin the average to within 5%. Below it, **Data confidence** rates the history and inputs as high, medium, or low from seven factors. It is a heuristic, not a probability, and cannot be high until a pilot measures the technology.

The confidence intervals narrow with more runs; they do not say whether the inputs are right. For that, use **What the result depends on**.

### How the form and the result are laid out

The form keeps open only what the person must decide: what the technology is, what it acts on, how it helps, how much it handles and gets right, and what it costs, with **None**, **Half**, and **All** as quick choices for savings. Everything else sits under **Fine-tune (optional)**, each part closed with a one-line summary of what it holds: how it performs, new time it adds, team and workload, more about costs, and success and run settings. New time it adds opens by itself when the AI proposed some.

A result starts with the answer: the recommendation, one sentence on why, four facts (time to resolve, hands-on time freed and for whom, money in the first year with its 95% interval, and the share of runs meeting the success criteria), how far to trust it, and up to two things that would change it, from the break-even points already calculated. The reasons behind the recommendation are one click away. Every other part follows under **The detail behind it** as a row with its one-line answer. Selecting a row opens that part as a page of its own; **Back to the answer**, or Escape, returns to the answer as it was left.

### Comparing two simulations

With two finished simulations, select **Compare** above **Your simulations**. Choose the first and second runs. Inputs show Same or Changed. Outcomes show the second minus the first.

## What it does not do yet

| Missing | Spec | Effect |
|---|---|---|
| Several technologies, rerouting, inserted activities | FR-010 | One technology on one activity per simulation. Deferred on purpose: no P2 work before the P0 demo dataset exists |
| Benchmark replay of a technology against real historical cases | FR-011 | The agent's drafts are estimates, labelled as such, not measurements |
| Holidays, shifts, and different hours for different people | FR-006 | One schedule for the whole team. Leave working hours off for teams with shifts or on-call cover |
| Two inputs varied together | FR-022 | Sensitivity varies one input at a time |
| Several held-out periods | FR-023 | One split, so the held-out error is a single check rather than a statistical test |
| SimPy cross-check of the engine | §3 | The engine is checked against queueing theory in the test suite instead |
