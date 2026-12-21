# Installation

## Requirements

- Node 24.22.1 or later (Forge CLI 16 requires `^22.23.4 || ^24.22.1 || >=26.12.1`)
- A free Atlassian account
- An Atlassian site you administer, either:
  - a [demo site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) from `forge site provision` (only available after `forge login`): seeded data, enterprise Jira Service Management and Rovo, active for 90 days by default, or
  - a [traditional developer site](http://go.atlassian.com/cloud-dev): Jira Service Management is limited to 1 agent

## Create the API token

1. Open <https://id.atlassian.com/manage-profile/security/api-tokens>.
2. Select **Create API token with scopes**, name it, and choose an expiry after judging ends (February 3, 2027).
3. Select **Forge** as the app and keep the default scopes.
4. Create and copy the token. Paste it only into the `forge login` prompt. Never commit or share it.

## First-time setup

```bash
nvm install 24 && nvm use 24
npm install -g @forge/cli
forge login                     # your Atlassian email, then the scoped token
npm run install:all
```

Plaudit is already registered in the Developer Space “Plaudit”. **Keep the existing app ID in manifest.yml.** Registering again disconnects stored data.

## Deploy and install

```bash
npm run verify
forge lint
forge deploy
forge install --demo-site       # or: forge install, choose Jira, enter your site URL
```

Build before every deploy. The manifest serves `static/frontend/build`. Use the [submission checklist](codegeist-demo.md#before-submission) for production deployment and judge access.

## Set the monthly Claude budget

Only **Fill in with AI** calls Claude through Forge LLMs. The production budget
is at most 100 attempts per UTC calendar month across approved installations.
Each allocation covers every project and user in that installation. Development,
staging and unlisted installations have no paid fills. Manual entry, the sample
scenarios and Plaudit Analyst in Rovo remain available independently.

1. Run `forge login` if necessary. Run `forge install list -e production` and
   identify the **installation ID** for the Jira site you want to approve.
   Use the UUID, not the app ID, site ID or signed installation link.
2. Replace `INSTALLATION_UUID` below with that ID. To split the budget, use
   one comma-separated plan such as `FIRST_UUID=60,SECOND_UUID=40`. Each
   deployment replaces the entire plan. Missing, malformed, duplicate or
   over-budget allocations disable paid fills for everyone.

```bash
forge variables set -e production PLAUDIT_CLAUDE_ALLOCATIONS 'INSTALLATION_UUID=100'
npm run verify
forge deploy -e production
```

To disable all paid fills, unset the variable and redeploy. Verify that **Simulate**
shows **Fill in with AI** on the approved site and offers manual entry on a new
site. To avoid a paid request, just check whether the button appears.

**Keep allocations fixed for the month.** Forge isolates storage by installation.
If you need to reassign an allowance, disable the old plan before the month
ends and deploy the new one after the UTC rollover. Reassigning used slots
mid-month, including after reinstallation, can exceed the combined budget.
Requests made before the first protected deployment are not counted. Check
older active app versions separately if they still contain unguarded code.

Each attempt reserves a slot before contacting Claude, even if the response
fails or times out. Storage failures block the request. The slot contains
only a boolean, expires after 35 days and survives project deletion. A new
month uses new keys. This is a request limit, not a dollar limit on Forge.

## Use it

1. Open a project and choose **Plaudit**. In a service project it is in the left navigation.
2. Jira asks you to allow access the first time. Plaudit uses this to check your permissions.
3. Under **Period to import**, choose a period, then select **Import history** at the top right. You need to administer the project.

## Check the result against Jira

Run this search in Jira with your project key. Its count should match **Issues imported** for a 30-day import:

```
project = KEY AND (updated >= -30d OR statusCategory != Done)
```

Then open an issue's history and compare it with **Lifecycles > Latest changes**.

## Troubleshooting

| Message | Cause |
|---|---|
| An unexpected error occurred, right after creating a demo site | The site is still settling. Wait a minute and run the install again |
| Plaudit cannot browse this project | The app's account lacks Browse Projects. Give apps access in the project's permissions |
| Plaudit imported fewer work items than you can see | Security levels hide some work items from the app |
| Only project administrators can import | Your account lacks Administer Projects |
| Not logged in | Run `forge login` |

View logs with `forge logs`. They contain job IDs and error types, never issue content.
