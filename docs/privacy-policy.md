# Plaudit privacy policy

Effective November 27, 2026.

Plaudit is an app for Jira and Jira Service Management, built on Atlassian Forge. It runs entirely on Atlassian's infrastructure and sends no data to any service outside Atlassian.

## What Plaudit reads

**From Jira**, for a project whose history an administrator imports:

- when each work item changed status, and the statuses, work types, labels, components, and request types involved;
- links between work items and parent items, as IDs only;
- service target timings;
- when comments and worklogs were added, and how long the logged work took.

Plaudit does not request summaries, descriptions, names, or email addresses. Comment and worklog text, and the account IDs of the people involved, are discarded as they are read and never stored.

**From Atlassian's Teamwork Graph**, as the person viewing, when they open the Organization tab: teams linked to the project, how many people are in them, and the names of the other Jira projects those teams are linked to; goals the work contributes to; and counts of linked pull requests and deployments. These are shown to that person and never stored.

## What Plaudit stores

In Atlassian's Forge hosted storage, for each imported project:

- each work item's status history, with the details listed above;
- people as pseudonymous IDs, made with a keyed hash and a secret unique to each installation, never as names or account IDs;
- summaries of the workflow;
- simulations, with their inputs and results;
- technology drafts, including any description a person typed for **Fill in with AI**.

Jira labels are stored as written. If a team labels work items with people's names, those names are stored with the labels.

In the browser, Plaudit keeps one setting: that the first-visit guide was dismissed. It uses no cookies, analytics, or tracking.

## AI features

- **Fill in with AI** sends the description a person types, the names of the workflow's statuses, and the titles of Confluence pages linked to recent work items (titles only, as that person can see them), to a Claude model through Atlassian's Forge LLMs. Atlassian processes it under its own terms. Plaudit uses the response only to fill in the simulation form.
- **Plaudit Analyst**, the Rovo agent, answers with figures Plaudit has calculated. Rovo handles the conversation under Atlassian's terms.

## Who can see it

People who can browse a project in Jira can see Plaudit's figures for that project. Importing history and deleting data need project or Jira administrator permission.

## Keeping and deleting data

Data is kept until a new import replaces it or someone deletes it. A project administrator can remove all of Plaudit's data for a project with **Delete Plaudit data**, in the **More actions** menu (•••) at the top right of every Plaudit page. When the app is uninstalled, Atlassian removes its hosted storage under Forge's data policies.

## Sharing

Plaudit does not sell or share data, and does not send it to any service outside Atlassian.

## Changes

If this policy changes, the effective date above changes with it.

## Support

For questions, help, or a request to delete data, contact: **[support contact]**
