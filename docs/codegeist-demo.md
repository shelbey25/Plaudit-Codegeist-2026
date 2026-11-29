# Demoing Plaudit for Codegeist 2026

This guide covers the demo data, the test case that guarantees it, a video script under five minutes, the path judges should follow, and the submission text. Every figure quoted comes from the test case in [`tests/integration/demoScenario.test.ts`](../tests/integration/demoScenario.test.ts), so the script and the app agree.

## The pitch

**Every AI vendor says its product pays for itself. Plaudit tests that claim against your own Jira history before you spend a quarter and a budget on a pilot.**

- **Who it is for:** the person in a service or operations team who has to say yes or no to an AI tool: a support lead, a client services manager, an operations director.
- **The problem:** pilots are slow and costly, vendor figures are optimistic, and the hidden costs are easy to miss: complaints when the AI is wrong, slower work while people learn it, training, and work landing on people who are already busy.
- **What Plaudit does:** it rebuilds the team's workflow from Jira history, simulates it with and without the technology, and says whether to pilot, revise, or gather more evidence, and how far to trust that answer.

## What to enter

| | Enter? | Why |
|---|---|---|
| Category | **Apps for Business Teams** | Built for support and client services leaders deciding on AI. |
| Best Agents | **Yes** | `rovo:agent` "Plaudit Analyst" with eight `rovo:action`s, two of which save drafts after the person confirms. |
| Best Teamwork Graph integration | **Yes** | Reads linked teams, team size, goals, and linked pull requests and deployments through the Teamwork Graph API, and uses team size in simulations. |
| Best Marketplace published app | Only if you submit a listing | Needs a Marketplace vendor account and a submitted listing or review ticket. |
| Best app with Atlassian MCP | No | Plaudit does not expose an MCP server. |

## The test data

Judges install Plaudit on sites with no history, so **Load sample history** is what they will see. It loads 90 days of an invented client services desk through the real import, labelled as sample history everywhere. It was designed so every feature has something true to show:

| Fact | Figure | Where it shows |
|---|---|---|
| Work items | 648 over 90 days | Overview |
| Demand | New requests rise from about 43 to 55 a week, first four full weeks against the last four, and the team keeps up | Overview tiles, Created and completed |
| Time to finish | Median 14.2 h; 1 in 10 over 2.9 days | Overview summary |
| Where time goes | In progress 33%, Waiting for client 21%, Triage 19% | Overview, Where time goes |
| booking-client | 308 tasks, 6.8 h median, 2% reopened | Common lifecycles |
| billing | 104 tasks, 25.4 h median, 14% reopened, the most of any tag | Common lifecycles |
| onboarding | 87 tasks, 56.4 h median, 30% of its time waiting for the client | Common lifecycles |
| Roles | Front desk (New request, Triage, Waiting for client), back office (In progress, Quality check, Escalated), one person in both | Simulate, Team and workload |
| Waiting work | 3% blocked by other work; 15% are parts of a larger onboarding item | Simulate, Team and workload |
| Measured effort | 65% of items log work, 507 hours in all | Overview, Where logged work happens |
| Service targets | First response met 70%, resolution met 58% | Overview, Service targets |

Exact figures can move a little with the weekday the sample is loaded, because weekday patterns shift.

## The test case

Three simulations tell one story: the AI the vendor pitched does not pay, the boring one does. Use these inputs; the test runs exactly the same ones.

| | A. AI receptionist, as sold | B. AI receptionist, realistic | C. AI drafting assistant |
|---|---|---|---|
| Acts on | Triage | Triage | In progress |
| How it helps | Does the work | Does the work | Speeds people up |
| Handles, gets right | 70%, 90% | 60%, 80% | 80%, 85% |
| Time it removes | 80% of waiting | 80% of waiting | 35% of hands-on time, 20% of waiting |
| People check | 10% of outputs, 2 min | 20% of outputs, 3 min | None |
| Extra time when it fails | 10 min | 15 min | 10 min |
| Costs | $8,000 once, $900 a month, $0.10 a case | Same | $3,000 once, $400 a month, $0.05 a case |
| New time it adds | None | Callers it got wrong complain (50% of failures, 20 min, after 4 h); learning the console (30% slower, 5% after 30 days); training 3 h per person | Training 2 h per person |

For all three: $45 an hour, **50%** of released time counted as savings, and one success criterion, **Annual net benefit is above zero**. Leave team, roles, and waiting work at their defaults.

What each run says:

| | A | B | C |
|---|---|---|---|
| Recommendation | Revise the technology | Revise the technology | **Proceed to a controlled pilot** |
| Median resolution | 13.8 h → 11.7 h | 13.8 h → 12.6 h | 13.8 h → 13.1 h |
| Who gets time back | Front desk, 15.6 h a month (busy 5% → 2%) | Front desk, 1.1 h a month: complaints (4.3 h) and learning (4.7 h) eat it | Back office, 32.7 h a month (busy 24% → 21%) |
| Annual net benefit | −$13,346 (95% interval −$13,458 to −$13,233) | −$18,983 | **+$2,243** (95% interval $2,037 to $2,450) |
| Payback | Never | Never | 7.1 months |
| What it depends on | Pays only below 30% of its price | Pays at almost no price | Needs at least 76% accuracy |
| Meets the criterion | 0% of runs | 0% of runs | 100% of runs |

All three: the baseline is within 3% of history, and within 19% of a busier later period it never saw. Data confidence is medium, because no pilot has measured the technology yet.

**To check before recording:**

```
DEMO_PRINT=1 npx vitest run tests/integration/demoScenario.test.ts
```

It asserts every beat of the story and prints these figures.

## Before you record

1. **Production is deployed and installed on plaudit.atlassian.net** (TASKS 8.1). Record there, on a project named Client Services. Judges still need an installation link: in the developer console, open Plaudit, then **Distribution**, turn on sharing, and generate a link for the production environment. Put it under Access on Devpost.
2. **Check the judges' path below on plaudit.atlassian.net** before recording. After any later production deploy, run `forge install --upgrade -e production --site plaudit.atlassian.net --product jira` there.
3. **Rovo:** the site needs Rovo. Open the chat once and confirm Plaudit Analyst answers.
4. **Teamwork Graph:** link a team to the Jira project, so **Load from Atlassian** shows a team and its size. Goals do not appear with sample history, because its work items are invented.
5. **Load sample history** on the project you will show.
6. **Pre-run simulations B and C.** A run takes a minute or two on Forge; show it starting, then cut to the finished one.
7. **Screen:** 1440 px wide, browser zoom 110%, notifications off, light theme. Hide bookmarks.
8. **Fill in with AI** calls Forge LLMs, which bills your Forge account about one cent a fill. Run it once before recording to warm it up.

## The video, 4:45

Talk over the screen; keep the cursor slow. Each line is what to say; brackets are what to do.

**0:00 to 0:25. The problem.**
"Every AI vendor says their product pays for itself. Before a support team spends $8,000 and a quarter on a pilot, Plaudit tests that claim against their own Jira history." [Plaudit Overview, sample banner visible.]

**0:25 to 0:55. The baseline, measured.**
"Plaudit rebuilt this team's workflow from 648 work items. Half finish within 14 hours. Most time goes to In progress, then waiting for clients. And demand rose through the quarter, from about 43 to 55 new requests a week, and the team is only just keeping up." [Point to the summary, then the two tiles under it.] "This is sample history so you can try it on any site. On your project, it is your own."

**0:55 to 1:20. Each kind of work, separately.**
[Lifecycles tab.] "Grouped by tag, bookings take under 7 hours, billing is reopened most, and onboarding takes 56 hours, mostly waiting on the client. Plaudit models each kind of work separately, which is why its baseline matches history within 3%." [Open Common lifecycles and scroll to onboarding.]

**1:20 to 2:00. Describe the technology.**
[Overview, **Test a technology**.] Paste into **What it does**: "AI receptionist that answers calls, books and triages requests, and hands anything unusual to a person. Vendor says it handles 70% of requests at 90% accuracy, $900 a month plus setup." [Fill in with AI.] "Forge LLMs fill in the simulation. Every figure the AI chose is tagged as an estimate." [Under Fine-tune, open **Team and workload**.] "Everything else is filled in from history and folded away. Plaudit found the roles from history: a front desk, a back office, one person in both. It also holds blocked work and parent items, as history shows." [Set the inputs to A, run, cut to the result.]

**2:00 to 2:45. The answer, and why.**
"The answer comes first: revise it. It loses money in every run, about $13,000 a year. It frees 16 hours a month for the front desk, and here is what would change the answer: it only pays below 30% of its price." [Point to the answer's facts, then **What would change the answer**.] "Everything behind it is one line each, open when you want it." [Open **What else it touches**; it opens as its own page.] "The front desk was only 5% busy, so those hours were never the problem." [**Back to the answer**.]

**2:45 to 3:20. The hidden costs, with Rovo.**
[Ask Plaudit Analyst.] "Walk through our flow with the AI receptionist and find the new work it adds." [Show it proposing complaints and learning time, then confirming.] "Callers it gets wrong complain, and people learn a new console. Run with those" [cut to B] "and the front desk's savings disappear."

**3:20 to 4:05. What to buy instead.**
[Open C.] "A drafting assistant for the back office is less exciting: pilot it. It pays for itself in the first year, frees 33 hours a month for the back office, and works in every run. The 95% interval is $2,000 to $2,450 a year." [Point to the answer's facts.] "And what would change the answer becomes the pilot's success criterion: it must be right at least 76% of the time." [Point to **What would change the answer**, then Compare A and C side by side.]

**4:05 to 4:30. Why you can trust it.**
"Built from the first two months, the model predicted the last month within 19%, and it says so. Data confidence is medium until a pilot measures the technology, and the rating is labelled a heuristic, not a probability." [The trust line under the answer, then open **How sure these results are**.] "Teams come from Atlassian's Teamwork Graph, read as you, never stored." [Overview, Teams and goals.]

**4:30 to 4:45. Close.**
"Plaudit: test the AI before you pay for the pilot. Built on Forge with Jira, Jira Service Management, a Rovo agent, Teamwork Graph, and Forge LLMs."

## The judges' path

Put this under Access on Devpost.

1. Install with the link, open any Jira project, and select **Plaudit**. Allow access when asked.
2. Select **Load sample history** (under a minute). Every tab is labelled as sample.
3. **Overview:** three steps across the top say where you are; the summary answers first. **Lifecycles:** every section starts closed; open **Common lifecycles** to see each tag in full, and **What slows work down** for the costliest detours.
4. Select **Test a technology**. Describe one in your own words and select **Fill in with AI**, or select **Start from a blank form**. Only the essentials are open; the rest is filled in from history. Select **Review inputs**, then **Run simulation** (a minute or two).
5. Read the answer at the top: the recommendation, why, four facts, how far to trust it, and what would change it. Open any part below it for the detail.
6. Optional: ask **Plaudit Analyst** "Walk through our flow with an AI receptionist and find the new work it adds."
7. To try real data instead: **Import history** on a project with status changes.

## Submission text

**How it meets the technology requirement:** Plaudit is a Forge app with a Jira project page in Custom UI and a backend of resolvers and asynchronous queue consumers. It reads Jira and Jira Service Management history through the REST API: issues, changelogs, worklogs, comments, links, request types, and SLAs. It keeps each item's status history in Forge storage with people pseudonymized, and never stores descriptions or comment text. It runs a discrete-event simulation with paired random numbers inside Forge functions, checks the baseline against later history it never saw, and reports 95% confidence intervals. A Rovo agent, Plaudit Analyst, answers through eight actions and can draft technologies and their hidden costs for the person to check. The Teamwork Graph API supplies linked teams, team size, goals, and engineering work, read as the viewer and never stored. Forge LLMs turn a plain description into simulation inputs, labelled as AI estimates.

## If something goes wrong while recording

| Problem | Do this |
|---|---|
| Fill in with AI fails or is slow | Show the error message once, then fill the form by hand. Say the AI is optional. |
| Rovo does not answer | Use a pre-recorded clip of the agent, or drafts already saved in the Simulate tab. |
| Teamwork Graph shows nothing | Say it reads as the signed-in person, and that no team is linked on this site. |
| A run takes longer than two minutes | Cut to the pre-run result. |
