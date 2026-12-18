# Error tracking

Otterflo can send its errors to [PostHog](https://posthog.com)'s error tracking, so you see what failed and why. **It is off by default.** A server without `POSTHOG_PROJECT_TOKEN` creates no PostHog client, never loads PostHog's library, sends nothing anywhere, and its web app loads no reporter. Self-hosted servers send nothing unless you turn it on, and then only to the PostHog project you name.

## Turn it on

1. In PostHog, create a project (or use one of yours) and copy its **project token** (`phc_…`). It can only send events, which is why PostHog calls it public, but Otterflo keeps it on the server anyway.
2. Set it in the API's settings, and the host if your project isn't on PostHog's US cloud:

   ```
   POSTHOG_PROJECT_TOKEN=phc_your_project_token
   POSTHOG_HOST=https://eu.i.posthog.com
   ```

   `POSTHOG_HOST` defaults to `https://us.i.posthog.com`; a PostHog of your own works too. Optionally set `OTTERFLO_VERSION` to the release you run, so each report says which.
3. Restart the API. Its log says `Error tracking is on: reports go to us.i.posthog.com.`, and `GET /v1/error-reports/settings` answers `{"enabled": true}`. Errors show up under **Error tracking** in PostHog.

To turn it off, unset `POSTHOG_PROJECT_TOKEN` and restart. Reports still queued go out when the API shuts down.

## What is sent

- **The API's unhandled errors:** every request it answers with an unexpected `5xx`.
- **Handled failures that hide their cause:** a GitHub refusal the app shows in its own words ("GitHub couldn't list the pull requests…") is reported with GitHub's own message, its status, a GraphQL error's type and path, the operation's name and the repository.
- **The web app's errors:** uncaught errors, promise rejections nobody caught, and errors a screen's error boundary caught. The browser sends them to your API (`POST /v1/error-reports`), which relays them: the browser never talks to PostHog, needs no change to the app's Content-Security-Policy, and never holds the token. At most 20 a minute from one address, and 30 from one tab.

Each report carries the error's class, message and stack, and:

- the person's **user id** and the **workspace id**, never a name or an email address;
- the **route's pattern** (`/v1/workspaces/:id/files/*`, `/w/$workspace/files/$`), never the path, which can name files, and never a query string;
- the **environment** (`self-hosted`, or `hosted` on Otterflo's own service), the **version**, and which part failed (`api` or `web`).

## What is never sent

Request or response bodies, file contents, prompts, tokens and keys, `Authorization` and `Cookie` headers, query strings, names and email addresses. Before anything leaves, messages, stacks and facts are scrubbed: token-shaped text (API keys, GitHub and Otterflo tokens, JWTs, private keys, a URL's password), the values of the server's own secrets from its environment, credential headers and values, query strings and email addresses are replaced with `[redacted]`, `?…` or `[email]`. PostHog's GeoIP lookup is off, no person profiles are made, and nothing is captured on its own: no clicks, no text, no page views and no session replay.
