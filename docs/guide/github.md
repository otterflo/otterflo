# GitHub

Connect GitHub once, put your repos in Files, and agents change the code the way a teammate would: on a branch of their own, with a pull request you review.

## Connect GitHub

Open **Plugins › GitHub** and choose **Install on GitHub**. Only owners and admins can. GitHub asks which repos to share with the app: pick some, or all of them. You can share more later from **Share more repos from GitHub**.

On hosted Otterflo, and on a server linked to Otterflo Cloud, this is Otterflo's own app: on GitHub, pushes and pull requests show as **otterflo[bot]**. Commits stay the agent's, for its person, such as "Claude Code for Alex Morgan".

## Add a repo to Files

Each shared repo has **Add to Files** in Plugins › GitHub. Pick where it goes, inside a team folder, such as `/Engineering/projects/acme/app`. Whoever can open that folder can use the repo.

Git owns the files in a repo folder. Otterflo doesn't keep versions of them, and nobody saves files there directly: changes go through a branch. Drop a document on a repo folder and Otterflo asks whether to put it beside the repo or add it to the repo, which goes through a task's branch.

## The repo page

Open a repo folder and its page has tabs, as on GitHub:

- **Code**: the files at a branch (pick another in the branch menu), and the folder's README under them.
- **Pull requests**: the repo's pull requests, 25 a page, with **Open** and **Closed** and their counts. Narrow the list by **Author**, by **Checks** (passing, failing or running) or by words in the search box, and sort it by recently updated, newest, oldest or most commented. The quick views say how many each holds:
  - **All open**: every open pull request.
  - **Needs your review**: those waiting for your review on GitHub. It needs your own GitHub account: without one it says **Connect GitHub**.
  - **Yours**: those you opened on GitHub, and those Otterflo opened for your tasks and chats.
  - **From agents**: those Otterflo's agents opened, for anyone.
  - **Checks failing**: those whose checks failed.

  Each row shows the branch, who it's for ("Otterflo for Alex Morgan") or who opened it, its checks, its review (Approved, Changes requested, Review needed or Draft) and its comments.

  When GitHub won't give the list, the tab says why in a line above the rows: Otterflo's GitHub App needs new permissions on the account (an owner accepts them on GitHub; **Review on GitHub** opens the page), GitHub's limit is used up until a time, or GitHub refused the App. **Details** shows GitHub's own words. The rows are then the open pull requests, without their checks, review or comments, and the filters wait until the list is back. When the App can't read checks on the account yet, the rows come without them, a quiet line says so, and **Checks failing** and the **Checks** filter step aside.
- **Branches**: the branches tasks and chats made, whether each is pushed, and its pull request. Pick one to see its code.

The tab is part of the page's address, so a link opens it and Back returns to the tab before.

## How agents work on a branch

- **One branch per conversation.** Each task or chat gets its own branch in a repo the first time it changes that repo: `otterflo/DEV-12-fix-the-login-page` for a task, `otterflo/chat-4f0e1a2b-…` for a chat. Reading code, searching and answering make no branch. A task's later runs keep working on the same branch.
- **A checkout of its own.** Every agent, Otterflo's own agent included, works in a checkout of the repo in its sandbox. A run on your Mac works in a worktree of your own clone and leaves your checkout as you left it.
- **No GitHub token in the sandbox.** Fetches and pushes go through Otterflo, which adds the credentials on the way out.

## Packages a repo needs

An agent starts on a repo right away: Otterflo doesn't install the repo's packages first. The agent installs them itself when it has to run, build or test the code. When Otterflo has a ready copy of them from earlier, the run starts with it.

**Private npm packages** need a token when a coding agent such as Claude Code works in the cloud:

1. Commit an `.npmrc` that names the token without holding it: `//registry.npmjs.org/:_authToken=${NPM_TOKEN}`. An `.npmrc` that is only on your computer isn't in the agent's checkout.
2. Add the token in **Settings › Secrets** under the same name, `NPM_TOKEN`, for that repo, and pick the runs that may use it. Owners and admins can.

Chats are off for a secret unless you pick them. Then Otterflo asks you each time the agent starts, even for a message that needs no packages. On your Mac, agents use what your computer has, so there is nothing to add.

## The push rule

- An agent pushes its conversation's own branch **without asking**. You review the work at the pull request.
- **Rewriting the branch asks first:** a force push waits for your OK.
- Nothing ever pushes to the default branch, a tag or anyone else's branch.

To make pushes ask, or turn them off, change **Push to GitHub** in Settings › Agent rules. See [What agents do on their own](agent-rules.md).

## Pull requests

- **A task** opens its pull request when a run ends, for each repo it pushed to. When the run failed or was stopped, the work it left is pushed and the pull request opens as a draft.
- **A chat** opens one when you press **Open pull request** on its branch strip, or when the agent asks to.
- **The Code card** on a task, and the branch strip under a chat, show the branch, how far ahead it is, its pull request and its checks.
- **Merged** moves the task to Done.
- **The pull request's page** opens from any of them: review, comment, check and merge it in Otterflo. See [Pull requests in Otterflo](pull-requests.md).

## Watching and "Fix the failing check"

Otterflo watches every pull request it opened. These wake the same task or chat, which fixes what they say and pushes:

- A check that failed: GitHub's checks and commit statuses alike. A canceled check doesn't count.
- A review or review comment from someone else.
- A conflict with the base branch.

When a failing check is a GitHub Actions job, the agent sees the end of its log, so it starts from the real error.

On a task, **Fix the failing check** under a failed check does the same on demand: a new run on the same branch, told which check failed.

Watching stops when the pull request is merged or closed, after 10 wakes in a row with no new commits, or when you switch **Watching** off on the Code card or branch strip.

## Agents and review comments

Agents read a pull request's review threads (`list_review_threads`), reply in them (`reply_to_review_comment`), resolve them (`resolve_review_thread`), change the title or description (`update_pull_request`) and bring the base's new commits into the branch (`update_pull_request_branch`). On their own conversation's pull request these run without asking; on any other they ask first. Updating a branch by rebase rewrites it, so it asks, as a force push does.

## Merging

An agent never merges on its own. When the work is ready, it asks with a card: **Merge #482 …?** Press **Merge**, or **Not now**. GitHub's branch protection still applies: required checks and reviews must pass first. When you've connected your own GitHub account, the merge shows as you on GitHub. You can also merge on the pull request's page.

## When repos are missing

A run that would have had repos but got none says why in the run, with a link to Plugins › GitHub:

- GitHub isn't set up on this server.
- GitHub isn't connected to this workspace.
- The app is suspended on GitHub.
- A repo isn't shared with the app any more.
- The server's git proxy has no public address, so a run on your own server can't reach it.

A repo removed from the app's repositories on GitHub stays in Files, marked as not shared, until it is shared again.

## Self-hosting

A self-hosted server either links to Otterflo Cloud with GitHub on, or registers a GitHub App of its own. See [GitHub for self-hosted servers](../self-hosting/github.md).
