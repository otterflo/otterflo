# Your GitHub account

Connect your own GitHub account once, and the reviews, comments and merges you make in Otterflo show as you on GitHub. Agents keep working through the workspace's GitHub App, as before.

Only you can use your account, in every workspace you belong to on this server. It reaches the repos where the workspace's GitHub App is installed and that your GitHub account may change: GitHub decides the rest.

## Connect it

Open **Settings › Connected accounts** and choose **Connect GitHub** on the GitHub card. The page where you read a change's code offers the same in a line above it: **Comment and review as yourself**.

GitHub asks you to authorize the workspace's app the first time. On hosted Otterflo, and on a server linked to Otterflo Cloud, a page first names the server and you, such as "Acme's Otterflo asks for Alex Morgan": choose **Continue to GitHub**. You come back to the page you started from, and a message says **GitHub connected as alexmorgan**.

The card then shows **Connected**, your GitHub account, the day you connected it and **Disconnect**.

One GitHub account goes with one Otterflo account on a server. A GitHub account someone else here has connected can't be connected to yours until they disconnect it.

## What changes in Code

| Action | Connected | Not connected |
|---|---|---|
| **Approve**, **Request changes** | As you | Connect GitHub first |
| Comments and replies | As you | Through the app, signed "Alex Morgan via Otterflo" |
| Merge, update the branch, close, edit, reviewers, resolve threads | As you | Through the app, for the person whose chat or task made the pull request, and for owners and admins |

Otterflo never switches who you are on its own. When GitHub refuses you, say because your account can't merge in that repo, the page says so, and offers to do it through the workspace's app where that is allowed. See [Code](code.md) for all you can do with a change.

Agents never use your account. Their pull requests stay the app's, such as "Otterflo for Alex Morgan", so you can approve them.

## Needs attention

Your sign-in ends when you remove the app from your authorized apps on GitHub, or when it goes unused for six months. The card then shows **Needs attention**, and Code says **Your GitHub sign-in ended**. Choose **Connect again**. Until you do, Otterflo doesn't act as you, and never quietly uses the workspace's app in your place.

## Hide the line above the code

**×** at its end hides it on this device for 30 days. When your sign-in has ended, the line is there anyway, with no **×**.

## Disconnect

Choose **Disconnect** on the card, then **Disconnect** again in the question. Your reviews and merges in Otterflo stop showing as you, comments go through the workspace's app as "Alex Morgan via Otterflo", and approving needs you to connect again. Disconnecting here ends Otterflo's sign-in on this server only; the app stays among your authorized apps on GitHub, where you can remove it too.

## When there's no Connect button

The card says why:

- **GitHub isn't set up on this server.** An owner or admin connects GitHub first: see [GitHub](github.md).
- **Ask your server's admin to add the GitHub App's client ID and secret.** A self-hosted server's own app needs them for people to sign in: see [GitHub for self-hosted servers](../self-hosting/github.md).
- **Otterflo Cloud's GitHub service is off for this server.**
- **Otterflo Cloud can't be reached right now.** Try again later.

## If connecting didn't work

You come back with one of these:

- **GitHub wasn't connected: you canceled on GitHub.**
- **That took too long. Connect GitHub again.** Connecting has 10 minutes from the button to GitHub's answer.
- **You came back signed in as someone else.** Sign in to Otterflo as the person who started, then connect again.
- **That GitHub account is connected to another Otterflo account here.** Disconnect it there first.
- **GitHub didn't answer. Try again in a minute.**
- **GitHub couldn't be connected. Try again.**
