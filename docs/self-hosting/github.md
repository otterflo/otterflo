# GitHub

A self-hosted server reaches GitHub one of two ways:

1. **Through Otterflo Cloud.** Link the server with GitHub on ([otterflo-cloud.md](otterflo-cloud.md)). Workspaces install Otterflo's own GitHub App, and there is nothing to register. Pushes and pull requests show as `otterflo[bot]`.
2. **Your own GitHub App.** Register an App for your server and give the API its settings. `GITHUB_PROVIDER=auto` (the default) picks it whenever `GITHUB_APP_ID` is set; `GITHUB_PROVIDER=direct` insists on it.

What people see once it works is in the [user guide](../guide/github.md).

## Register the App

On GitHub: **Settings › Developer settings › GitHub Apps › New GitHub App** (for an organization, its own settings page).

| Setting | Value |
|---|---|
| Homepage URL | The web app, `WEB_URL` |
| Callback URLs | `<API_PUBLIC_URL>/v1/github/setup` **first** (installs use the first one), then `<API_PUBLIC_URL>/v1/me/github/callback` (people connecting their own GitHub account), with **Request user authorization (OAuth) during installation** on. GitHub matches them exactly: no query string, the scheme and host as written |
| Setup URL | `<API_PUBLIC_URL>/v1/github/setup`, with **Redirect on update** on |
| Webhook | Active, URL `<API_PUBLIC_URL>/v1/github/webhooks`, a random secret of 32 bytes or more, SSL verification on |
| Where it can be installed | Any account, or only yours |
| Optional features | **User-to-server token expiration** on (new Apps have it on; an older App shows "Opt-in"), so people's tokens last 8 hours and are refreshed |

**Repository permissions:**

| Permission | Access | What for |
|---|---|---|
| Contents | Read and write | Checkouts, pushes to agents' branches, merges |
| Pull requests | Read and write | Opening pull requests, reading them, commenting |
| Workflows | Read and write | Pushes and merges that change files in `.github/workflows` |
| Checks | Read | Check runs on a branch |
| Commit statuses | Read | CI that reports commit statuses instead of checks |
| Actions | Read | The end of a failing job's log, for the agent that fixes it |
| Issues | Read and write | A pull request's plain comments arrive as issue comments |
| Metadata | Read | Required by GitHub |

No organization or account permissions: reading a person's own profile when they connect their GitHub account needs none.

**Events:** Pull request, Push, Check suite, Check run, Status, Issue comment, Pull request review, Pull request review comment. Installation and Installation repositories come to every App.

Then, on the App's page, generate a private key (a `.pem` file) and note the App's ID, its name in its URL (`https://github.com/apps/<slug>`), and its client ID and a client secret.

## The API's settings

| Variable | What |
|---|---|
| `GITHUB_APP_ID` | The App's ID |
| `GITHUB_APP_SLUG` | The App's name in its URL, for the install link |
| `GITHUB_APP_PRIVATE_KEY_PATH` | A file holding the App's private key. Never commit it |
| `GITHUB_WEBHOOK_SECRET` | The webhook's secret |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | The App's OAuth client: proves the person who installs the App can open that installation, and lets people connect their own GitHub account (below). Required in production |
| `GITHUB_API_URL`, `GITHUB_URL` | Optional: `https://api.github.com` and `https://github.com` by default |
| `GIT_COMMIT_EMAIL` | Optional: the address on agents' commits, `agents@otterflo.invalid` by default |

`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PATH` and `GITHUB_WEBHOOK_SECRET` go together: all three or none, else the API doesn't start. Without them, GitHub is off and its routes answer `503`. Restart the API, then an owner or admin installs the App from **Plugins › GitHub**.

## People's own GitHub accounts

Each person can connect their own GitHub account in **Settings › Connected accounts**, through the same App's user authorization: the reviews, comments and merges they make in Otterflo then show as them on GitHub. Agents keep working as the App. It needs the second callback URL above, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`; without the client, the page says to ask the server's admin for them.

- A person's token can do only what both the App and the person may do, on repos where the App is installed.
- The tokens are sealed in the database with the server's encryption keys ([encryption-keys.md](encryption-keys.md); `keys reseal` covers them), refreshed before they end, and never sent to a browser, a run or a log.
- With token expiration off, the tokens never end, and the API logs once: "The GitHub App's user tokens don't expire. Turn on User-to-server token expiration in its settings."
- Disconnect revokes that one token, never the person's authorization of the App. A person who removes the App from their authorized apps on GitHub is asked to connect again (GitHub sends the App's webhook `github_app_authorization` without any event ticked).
- A link made under another provider than the server's now (your own App after Otterflo Cloud, or the reverse) counts as none: people connect again.

Through Otterflo Cloud there is nothing to set: the cloud holds the App's client secret and the people's tokens, and shows a confirmation page before GitHub's.

## Runs and the git proxy

Runs never hold a GitHub token. They fetch and push through a git proxy that adds the App's token on the way out.

- **`AGENTS_SERVICE_TOKEN`**, the same value for the API and the runner. Without it, runs get no repos.
- **`GIT_PROXY_URL`**: the runner's git proxy as sandboxes reach it. The default, `http://models.otterflo.internal:4311`, fits the standard setup; a runner's own `GIT_PROXY_URL` wins.
- **`GIT_PROXY_PUBLIC_URL`**: the git proxy at a public HTTPS address, for runs on runners outside your deployment, such as a person's or a team's own server. Without it, those runs work without repos, and say so in the run.

A run that would have had repos but got none says why in the run, with a link to Plugins › GitHub.

## Adding permissions to an App you have

When you add permissions to an existing App, such as Workflows, Commit statuses or Actions, GitHub asks each installation's owner to accept them: on the account's or organization's **Settings › GitHub Apps** (installed apps), **Review request**. Until they do, Otterflo keeps working without them:

- Pushes that change files in `.github/workflows` are refused by GitHub.
- Commit statuses and Actions logs are left out; check runs still show.

Subscribe the App to the new events too (**Permissions & events**), such as Status.

## Behind a proxy

Route `/v1/github/webhooks` to the API like any API path, with no session check in front of it. Keep the body and its `Content-Type` as they are, pass `X-Hub-Signature-256`, `X-GitHub-Event` and `X-GitHub-Delivery`, and allow bodies up to 25 MB. GitHub must be able to reach the URL: in development, use a tunnel.
