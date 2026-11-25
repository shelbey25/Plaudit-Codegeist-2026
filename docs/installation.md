# Installation

## Requirements

- Node 24.22.1 or later (Forge CLI 16 requires `^22.23.4 || ^24.22.1 || >=26.12.1`)
- A free [Atlassian cloud developer site](https://developer.atlassian.com/platform/forge/getting-started/) with Jira Service Management or Jira
- Site administrator access on that site

## First-time setup

```bash
nvm install 24 && nvm use 24
npm install -g @forge/cli
forge login                     # needs an Atlassian API token
npm run install:all
forge register plaudit          # once only: writes the real app ID into manifest.yml
```

Commit the changed `manifest.yml`. Do not run `forge register` again: a new ID disconnects stored data.

## Deploy and install

```bash
npm run verify
forge lint
forge deploy
forge install                   # choose Jira, then enter your site URL
```

Build before every deploy. The manifest serves `static/frontend/build`.

## Use it

1. Open a project and choose **Plaudit**. In a service project it is in the left navigation.
2. Jira asks you to allow access the first time. Plaudit uses this to check your permissions.
3. Choose a period and select **Import history**. You need to administer the project.

## Check the result against Jira

Run this search in Jira with your project key. Its count should match **Issues imported** for a 30-day import:

```
project = KEY AND (updated >= -30d OR statusCategory != Done)
```

Then open an issue's history and compare it with **Observed workflow > Latest transitions**.

## Troubleshooting

| Message | Cause |
|---|---|
| Plaudit cannot browse this project | The app's account lacks Browse Projects. Give apps access in the project's permissions |
| Plaudit imported fewer issues than you can see | Issue security hides some issues from the app |
| Only project administrators can import | Your account lacks Administer Projects |
| Not logged in | Run `forge login` |

View logs with `forge logs`. They contain job IDs and error types, never issue content.
