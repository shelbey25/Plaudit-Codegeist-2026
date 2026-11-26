# Set up the demo site

Site: <https://one-atlas-cuve.atlassian.net>. Plaudit is already installed. About 15 minutes.

Jira now calls projects **spaces** and issues **work items**. Labels on your screen may differ slightly.

## 1. Get past the welcome page

1. Open the site and sign in with the Atlassian account used for `forge login`.
2. Skip the welcome questions, or pick any answers. They do not affect Plaudit.
3. If the page will not let you continue, open <https://one-atlas-cuve.atlassian.net/jira/projects> directly.

## 2. Check whether the sample data has real history

The site was created on November 25, 2026, so older dates mean the data was backdated. Open each search and note the number of results:

| Search | Question it answers |
|---|---|
| [`created <= -7d`](https://one-atlas-cuve.atlassian.net/issues/?jql=created%20%3C%3D%20-7d) | Are there older work items? |
| [`status CHANGED BEFORE startOfMonth()`](https://one-atlas-cuve.atlassian.net/issues/?jql=status%20CHANGED%20BEFORE%20startOfMonth%28%29) | Do they have older status changes? |

These dates assume you check in November or early December 2026. Run the second search in November.

- **Both above a few hundred:** the sample data may be usable.
- **Only the first:** items are backdated but their history is not. Plaudit will show few transitions.
- **Neither:** use section 7 and build up history over time.

If Plaudit says there is not enough history to simulate, it names the counts it found. To try every feature anyway, select **Load sample history**. It loads 90 days of an invented client services desk, labelled as sample on every tab and in Rovo, and the next **Import history** replaces it.

## 3. Run Plaudit

1. Open a space, preferably a **service** space with many work items.
2. Select **Plaudit**. It is in the left navigation of a service space, or a tab across the top of other spaces.
3. Select **Allow** when asked. This lets Plaudit check your permissions.
4. Choose **Last 365 days**, then **Import history**.
5. Check the count. This search should match **Issues imported**, with the space key in place of KEY:

   ```
   project = KEY AND (updated >= -365d OR statusCategory != Done)
   ```

## 4. Look at one tag

Open **Lifecycles**: tasks are grouped by tag, such as booking-client or onboarding, each with its time to finish, where its time goes, and its usual route. Open a group to see its tasks step by step, or switch **Group tasks by** to request type, work type, or component. Choosing a label or work type under **Show tasks with** narrows every tab to those tasks. If the list says to import again, the last import was made before tags existed.

## 5. Run a simulation

Follow [simulation.md](simulation.md#how-to-test-it-on-the-demo-site).

## 6. Test the Rovo agent

Select **Ask Plaudit Analyst** and work through the table in [rovo-agent.md](rovo-agent.md). Compare every figure with the dashboard.

## 7. Only if there is no usable service space

You must be a Jira administrator.

1. In the sidebar, select **+** next to **Spaces**.
2. Select **Service management**, choose a template, then **Use template**.
3. Name it **Plaudit Support** with key **PLD**. Team-managed and company-managed both work.
4. Select **Create space**, then **Continue to space** if a request-type gallery appears.

A new space has no history, so Plaudit will have little to show until work items move through statuses.

## If something goes wrong

| Problem | Try |
|---|---|
| Plaudit is missing | Refresh, look under the space's **More** or **Apps** menu, or try another space |
| Import button is disabled | You need to administer the space |
| "Plaudit cannot browse this project" | In the space's settings, give apps access |
| No "Ask Plaudit Analyst" button | Import first. If it is still missing, Rovo is off for this site |
| Search says the query is invalid | Switch the search box to JQL mode and paste the query |

## Send back

1. The two result counts from section 2
2. A screenshot of Plaudit's **Overview**
3. The Rovo agent's answers
