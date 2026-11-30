# Demoing Plaudit for Codegeist 2026

This guide covers the demo data, the test case that guarantees it, a video script under five minutes, the path judges should follow, and the submission text. Every figure quoted comes from the test case in [`tests/integration/demoScenario.test.ts`](../tests/integration/demoScenario.test.ts), so the script and the app agree.

## The pitch

**Every AI vendor says its product pays for itself. Plaudit tests that claim against your own Jira history before you pay for a pilot.**

### One person, one number

Dana runs a client services desk: 9 people, 648 requests a quarter in Jira Service Management. A vendor pitches an AI receptionist: "handles 70% of requests at 90% accuracy, $900 a month plus $8,000 setup." The quarter's budget allows one pilot.

Plaudit runs that pitch, exactly as sold, against Dana's own history. **It loses about $13,000 in its first year, in every one of 100 simulated runs.** The reason is in the data: the front desk it would relieve is only 5% busy, so the hours it frees were never the bottleneck. Add the costs the pitch left out, callers it gets wrong who complain and a new console to learn, and the loss grows to about $19,000. A $400-a-month drafting assistant for the busier back office pays for itself in 7 months, in every run. Dana pilots that one, and the pilot's success criterion is the break-even Plaudit found: right at least 76% of the time.

Dana is illustrative. The desk is Plaudit's sample history, which any judge can load, and every figure above comes from the test case below, so the app shows the same numbers.

### Why it matters now

Teams are buying AI on claims they cannot check, and the record is poor:

| Evidence | Source |
|---|---|
| 42% of companies abandoned most of their AI initiatives before production, up from 17% a year earlier. The average company scrapped 46% of its proofs of concept. | [S&P Global Market Intelligence, Voice of the Enterprise: AI & ML 2025](https://www.spglobal.com/market-intelligence/en/news-insights/research/ai-experiences-rapid-adoption-but-with-mixed-outcomes-highlights-from-vote-ai-machine-learning) |
| Gartner expects over 40% of agentic AI projects to be cancelled by the end of 2027, for escalating costs, unclear business value, or inadequate risk controls. It estimates only about 130 of thousands of "agentic" vendors are genuinely agentic. | [Gartner, June 2025](https://www.gartner.com/en/newsroom/press-releases/2025-06-25-gartner-predicts-over-40-percent-of-agentic-ai-projects-will-be-canceled-by-end-of-2027) |
| Gartner expects half of organizations that planned to cut customer service staff because of AI to abandon those plans by 2027. By December 2025 only 20% of service leaders had reduced staffing because of AI. | [Gartner, June 2025](https://www.gartner.com/en/newsroom/press-releases/2025-06-10-gartner-predicts-50-percent-of-organizations-will-abandon-plans-to-reduce-customer-service-workforce-due-to-ai); [Gartner, December 2025](https://www.gartner.com/en/newsroom/press-releases/2025-12-02-gartner-survey-finds-only-20-percent-of-customer-service-leaders-report-ai-driven-headcount-reduction) |
| Klarna went back to hiring human service agents in 2025. Its CEO said cost had been weighted too heavily and the result was lower quality. | [Bloomberg, May 2025](https://www.bloomberg.com/news/articles/2025-05-08/klarna-turns-from-ai-to-real-person-customer-service) |
| In a randomized trial, experienced developers were 19% slower with AI tools, yet believed they had been 20% faster. What people feel and what the workflow shows can point opposite ways. | [METR, July 2025](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/) |

Use one or two of these in the video, not all. The S&P Global and Gartner figures are the strongest, because they come from large surveys. MIT NANDA's widely quoted "95% of generative AI pilots fail" comes from a small, preliminary study, so leave it out.

### Who it is for, and what it does

- **Who it is for:** the person in a service or operations team who has to say yes or no to an AI tool: a support lead, a client services manager, an operations director.
- **The problem:** pilots are slow and costly, vendor figures are optimistic, and the hidden costs are easy to miss: complaints when the AI is wrong, slower work while people learn it, training, and work landing on people who are already busy.
- **What Plaudit does:** it rebuilds the team's workflow from Jira history, simulates it with and without the technology, and says whether to pilot, revise, or gather more evidence, how far to trust that answer, and what would change it.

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
4. **Teamwork Graph:** link a team to the Jira project, so the **Organization** tab shows a team, its size, and the other projects it works in. Goals do not appear with sample history, because its work items are invented.
5. **Load sample history** on the project you will show.
6. **Pre-run simulations B and C.** A run takes a minute or two on Forge; show it starting, then cut to the finished one.
7. **Screen:** 1440 px wide, browser zoom 110%, notifications off, light theme. Hide bookmarks.
8. **Fill in with AI** calls Forge LLMs, which bills your Forge account about one cent a fill. Run it once before recording to warm it up.

## The video, 4:50

About 530 spoken words, under four minutes at a calm pace; the rest is screen time. Each line is what to say; brackets are what to do; **Caption** is text to put on screen. Keep the cursor slow and pause a beat after each number.

**What each judging criterion sees, and where**

| Criterion | Where the video answers it |
|---|---|
| Presentation | Problem, who has it, and why it matters in the first 30 seconds; then one story, Dana's, from her data to her decision |
| Potential impact | Real failure rates in the opening; a specific person and a specific number: $13,000 not spent, a pilot that pays back in 7 months |
| Innovation | Testing a purchase against your own history, the hidden costs a vendor leaves out, and a model that checks itself against history it never saw |
| Technological implementation | Forge LLMs filling the form, a hundred simulated months with and without the AI, a Rovo agent with eight actions, Teamwork Graph |
| Design | The answer first, one line per detail, every detail one click away, nothing changed in Jira |

**0:00 to 0:30. The problem, and who has it.**
[Title card for three seconds: **Plaudit. Test the AI before you pay for the pilot.** Then the Overview, sample banner visible.]
"S&P Global found that 42% of companies abandoned most of their AI projects before production. Gartner expects over 40% of AI agent projects to be cancelled by 2027, for unclear value. Behind each one is someone like Dana. She runs a 9-person client services desk, and a vendor says its AI receptionist will pay for itself. She has one pilot budget and no way to check the claim. Plaudit checks it against her own Jira history, before she spends anything."
**Caption:** "Sources: S&P Global Market Intelligence 2025; Gartner, June 2025"

**0:30 to 1:00. Her workflow, measured.**
[Point to the summary headline, then the two tiles under it.]
"Plaudit is a Forge app inside Jira Service Management. It read 648 work items and every status change. Half finish within 14 hours; one in ten takes almost three days. Demand is up about a quarter, and the team is only just keeping up. This is sample history, so you can try it on any site. On a real project, it's your own."

**1:00 to 1:25. What slows it down.**
[Lifecycles tab. Open **What slows work down**, then **Common lifecycles**.]
"Nearly a third of requests wait on the client, and those take about six times as long. And each kind of work is modelled on its own: bookings close in under seven hours, onboarding takes more than two days."

**1:25 to 2:05. Describe the technology.**
[Overview, **Test a technology**. Paste into **What it does**: "AI receptionist that answers calls, books and triages requests, and hands anything unusual to a person. Vendor says it handles 70% of requests at 90% accuracy, $900 a month plus $8,000 setup." Select **Fill in with AI**.]
"Dana pastes the vendor's pitch. Forge LLMs turn it into a simulation, and every figure the AI chose is tagged, so nothing goes in unchecked." [Under Fine-tune, open **Team and workload**.] "Everything else comes from history. Plaudit found two groups from who moved the work: a front desk and a back office." [Set the inputs to A. **Review inputs**, **Run simulation**. Cut to the finished result.] "One click to review, one to run: a hundred simulated months, with and without the AI."

**2:05 to 2:45. The answer.**
[Result A. Point to the recommendation, the money fact, then **What would change the answer**.]
"The answer comes first: revise it. It loses about $13,000 in its first year, in every run. Why? The front desk it relieves is only 5% busy, so the hours it frees were never the bottleneck. And Plaudit says what would change the answer: it pays only below 30% of its price." [Open **What else it touches**; it fills the page. Then **Back to the answer**.] "Every detail is one line until you open it."

**2:45 to 3:20. The hidden costs, with Rovo.**
[Select **Ask Plaudit Analyst**. Type: "Walk through our flow with the AI receptionist and find the new work it adds." Show it proposing complaints and learning time, then confirming.]
"Vendors leave things out. Plaudit Analyst, a Rovo agent with eight actions, walks the workflow and drafts the new work the AI creates: callers it gets wrong will complain, and the team has to learn a new console. Dana confirms, and the drafts land in Plaudit." [Cut to result B.] "Run with them, and the loss grows to $19,000. The front desk's time savings all but vanish."
**Caption:** "Rovo agent: Plaudit Analyst, eight actions"

**3:20 to 4:00. What to buy instead.**
[Open result C. Point to the recommendation and the money fact.]
"So what should she pilot? A $400-a-month drafting assistant for the busier back office. Pilot it: it pays back in seven months, in every run, between about $2,000 and $2,450 a year at 95% confidence. And the break-even becomes the pilot's success measure: it must be right at least 76% of the time." [**All simulations**, **Compare**, A beside C.] "Compare puts the two side by side."

**4:00 to 4:35. Why she can trust it.**
[The trust line under the answer, then open **How sure these results are**. Then the **Organization** tab: the linked team, then **Who does the work**.]
"Can she trust it? Plaudit rebuilt the model from the first two months and predicted the third within 19%, and it shows that check on every result. Confidence stays medium until a pilot measures the AI, and it says why. Team size, and the other projects that team works in, come from Atlassian's Teamwork Graph, read as Dana and never stored. Nothing in Jira is ever changed."
**Caption:** "Organization tab: Teamwork Graph teams, and who does the work"

**4:35 to 4:50. Close.**
[Title card.]
"Dana didn't spend $13,000 on a tool that wouldn't pay. She piloted one that pays back in seven months. Plaudit: test the AI before you pay for the pilot. Built on Forge with Jira Service Management, a Rovo agent, Teamwork Graph, and Forge LLMs."
**Caption:** "Plaudit · Forge · Jira Service Management · Rovo · Teamwork Graph · Forge LLMs"

**Check before recording.** The test case fixes A, B, and C. Three figures come from the sample itself and can move a little with the weekday it was loaded: demand "up about a quarter" (the New requests tile), "nearly a third wait on the client, about six times as long" (What slows work down), and "under seven hours" and "more than two days" (Common lifecycles). Read them off the screen first and adjust the words if they have moved.

## The judges' path

Put this under Access on Devpost.

1. Install with the link, open any Jira project, and select **Plaudit**. Allow access when asked.
2. Select **Load sample history** (under a minute). Every tab is labelled as sample.
3. **Overview:** three steps across the top say where you are; the summary answers first. **Lifecycles:** every section starts closed; open **Common lifecycles** to compare the tags on one chart and see each in full, and **What slows work down** for the costliest detours.
4. Select **Test a technology**. Describe one in your own words and select **Fill in with AI**, or select **Start from a blank form**. Only the essentials are open; the rest is filled in from history. Select **Review inputs**, then **Run simulation** (a minute or two).
5. Read the answer at the top: the recommendation, why, four facts, how far to trust it, and what would change it. Open any part below it for the detail.
6. Optional: ask **Plaudit Analyst** "Walk through our flow with an AI receptionist and find the new work it adds."
7. To try real data instead: **Import history** on a project with status changes.

## Submission text

**Inspiration:** Teams are being asked to buy AI on the vendor's word. 42% of companies abandoned most of their AI initiatives before production last year (S&P Global), and Gartner expects over 40% of agentic AI projects to be cancelled by 2027 for unclear value. The people who decide, support leads and operations managers, already have the evidence they need: years of Jira history showing exactly how their work moves. Nothing let them test a claim against it.

**What it does, in one story:** A client services desk of 9 people is pitched an AI receptionist: 70% of requests handled, 90% accuracy, $900 a month. Plaudit simulates it on the desk's own 648 work items. It loses about $13,000 in its first year in every run, because the front desk it relieves is only 5% busy. A cheaper drafting assistant for the back office pays back in 7 months. The team pilots that one, with a success criterion Plaudit found: right at least 76% of the time.

**How it meets the technology requirement:** Plaudit is a Forge app with a Jira project page in Custom UI and a backend of resolvers and asynchronous queue consumers. It reads Jira and Jira Service Management history through the REST API: issues, changelogs, worklogs, comments, links, request types, and SLAs. It keeps each item's status history in Forge storage with people pseudonymized, and never stores descriptions or comment text. It runs a discrete-event simulation with paired random numbers inside Forge functions, checks the baseline against later history it never saw, and reports 95% confidence intervals. A Rovo agent, Plaudit Analyst, answers through eight actions and can draft technologies and their hidden costs for the person to check. The Teamwork Graph API supplies linked teams, team size, goals, and engineering work, read as the viewer and never stored. Forge LLMs turn a plain description into simulation inputs, labelled as AI estimates.

## If something goes wrong while recording

| Problem | Do this |
|---|---|
| Fill in with AI fails or is slow | Show the error message once, then fill the form by hand. Say the AI is optional. |
| Rovo does not answer | Use a pre-recorded clip of the agent, or drafts already saved in the Simulate tab. |
| Teamwork Graph shows nothing | Say it reads as the signed-in person, and that no team is linked on this site. |
| A run takes longer than two minutes | Cut to the pre-run result. |
