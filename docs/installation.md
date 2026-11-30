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
forge register plaudit          # once only: writes the real app ID into manifest.yml
```

Commit the changed `manifest.yml`. Do not run `forge register` again: a new ID disconnects stored data.

**Already done:** Plaudit is registered (the ID is in `manifest.yml`) in the Developer Space "Plaudit". Skip `forge register`.

## Deploy and install

```bash
npm run verify
forge lint
forge deploy
forge install --demo-site       # or: forge install, choose Jira, enter your site URL
```

Build before every deploy. The manifest serves `static/frontend/build`.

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
