# GitHub

Connect GitHub once, put your repos in Files, and agents change the code the way a teammate would: on a branch of their own, with a pull request you review.

## Connect GitHub

Open **Plugins › GitHub** and choose **Install on GitHub**. Only owners and admins can. GitHub asks which repos to share with the app: pick some, or all of them. You can share more later from **Share more from GitHub**.

On hosted Otterflo, and on a server linked to Otterflo Cloud, this is Otterflo's own app: on GitHub, pushes and pull requests show as **otterflo[bot]**. Commits stay the agent's, for its person, such as "Claude Code for Alex Morgan".

## Add a repo to Files

Each shared repo has **Add to Files** in Plugins › GitHub. Pick a team folder, or a folder inside one: the repo gets a new folder there, with its own name or one you type under **New folder**. Whoever can open that folder can use the repo.

Git owns the files in a repo folder. Otterflo doesn't keep versions of them, and nobody saves files there directly: changes go through a branch. Drop a document on a repo folder and Otterflo asks whether to put it beside the repo or add it to the repo, which goes through a task's branch.

To take a repo out again, right-click its folder in Files, or open its page and press **···**, and choose **Take out of Files…**. Only owners and admins can. Otterflo asks first and says what goes: its folder leaves Files, its merged changes leave the list in Code, chats and tasks lose their links to its branches, and work that isn't on GitHub yet is lost. The code and the pull requests stay on GitHub. If the workspace is a folder on your computer, your clone of the repo stays there too.

## Disconnect GitHub

Choose **Disconnect** in the **···** of Plugins › GitHub. Agents stop using its repos right away, and the repos leave Files, as when you take each one out. Otterflo asks first. To have them back, install the app again and add them. Secrets you saved for a repo work again when you add it to the same team folder.

Uninstalling the app on GitHub disconnects the workspace too, but Otterflo can't ask you there, so it leaves the repos in Files, marked as not connected. They work again once the app is installed again. If you are done with them, take them out from their folders.

## The repo's page

Click a repo's name in **Code**, or open its folder in Files. Both show the same page, with its code, its pull requests and its branches: see [Code](code.md#a-repositorys-page).

Sometimes GitHub gives less than the page wants to show. A quiet line then says why, and **Details** has GitHub's own words:

- **The list of pull requests can't be read.** Otterflo's GitHub App needs new permissions on the account (an owner accepts them on GitHub, and **Review on GitHub** opens the page), GitHub's limit is used up until a time, or GitHub refused the app. The page shows the open pull requests meanwhile, without their checks, reviews or comments, and the filters wait until the list is back.
- **"Checks aren't shown."** The app can't read checks on the account yet. The pull requests come without them, and what sorts them by their checks steps aside.

## How agents work on a branch

- **One branch per conversation.** Each task or chat gets its own branch in a repo the first time it changes that repo: `otterflo/DEV-12-fix-the-login-page` for a task, `otterflo/chat-4f0e1a2b-…` for a chat. Reading code, searching and answering make no branch. A task's later runs keep working on the same branch.
- **A checkout of its own.** Every agent, Otterflo's own agent included, works in a checkout of the repo in its sandbox. A run on your Mac works in a worktree of your own clone and leaves your checkout as you left it.
- **Up to eight repos per chat.** To be sure a chat has the one you mean, attach its folder to your message, or name it.
- **No GitHub token in the sandbox.** Fetches and pushes go through Otterflo, which adds the credentials on the way out.

## Packages a repo needs

An agent starts on a repo right away: Otterflo doesn't install the repo's packages first. The agent installs them itself when it has to run, build or test the code. When Otterflo has a ready copy of them from earlier, the run starts with it.

**Private npm packages** need a token when a coding agent such as Claude Code works in the cloud:

1. Commit an `.npmrc` that names the token without holding it: `//registry.npmjs.org/:_authToken=${NPM_TOKEN}`. An `.npmrc` that is only on your computer isn't in a cloud agent's checkout.
2. Add the token in **Settings › Secrets** under the same name, `NPM_TOKEN`, for that repo, and pick the runs that may use it. Owners and admins can.

Chats are off for a secret unless you pick them. Then Otterflo asks you each time the agent starts, even for a message that needs no packages. On your Mac, agents use what your computer has. If the repo's own `.npmrc` is one git skips, add it as a [private file](code.md#private-files).

## The push rule

- An agent pushes its conversation's own branch **without asking**. You review the work at the pull request.
- **Rewriting the branch asks first:** a force push waits for your OK.
- Nothing ever pushes to the default branch, a tag or anyone else's branch.

To make pushes ask, or turn them off, change **Push to GitHub** in Settings › Agent rules. See [What agents do on their own](agent-rules.md).

## Pull requests

- **A task** opens its pull request when a run ends, for each repo it pushed to. When the run failed or was stopped, the work it left is pushed and the pull request opens as a draft.
- **A chat** opens one when you press **Open pull request** in the line over its message box, or when the agent asks to. What the chat is called isn't in its text on GitHub: the one you open says "From a chat in Otterflo", with a link that opens for the chat's people. The branch's name does have the chat's title in it.
- **In Otterflo** it's a change in **Code**, with a page of its own where you read, review and merge it. The **Code** card on a task and the line over a chat's message box lead there. See [Code](code.md).
- **Merged** moves the task to Done.

## Watching and "Fix the failing check"

Otterflo watches every pull request it opened. These wake the same task or chat, which fixes what they say and pushes:

- A check that failed: GitHub's checks and commit statuses alike. A canceled check doesn't count.
- A review or review comment from someone else.
- A conflict with the base branch.

When a failing check is a GitHub Actions job, the agent sees the end of its log, so it starts from the real error.

**Fix the failing check** on a task, and **Fix with Otterflo** on the change's page, do the same on demand: a new run on the same branch, told which check failed.

Watching stops when the pull request is merged or closed, after 10 wakes in a row with no new commits, or when you turn it off: **Watch checks and comments** in the **···** of the change's page or of a task's Code card, or the eye over a chat's message box.

## Agents and review comments

Agents read a pull request's review threads (`list_review_threads`), reply in them (`reply_to_review_comment`), resolve them (`resolve_review_thread`), change the title or description (`update_pull_request`) and bring the base's new commits into the branch (`update_pull_request_branch`). On their own conversation's pull request these run without asking; on any other they ask first. Updating a branch by rebase rewrites it, so it asks, as a force push does.

## Merging

An agent never merges on its own. When the work is ready, it asks with a card: **Merge #482 …?** Press **Merge**, or **Not yet**. GitHub's branch protection still applies: required checks and reviews must pass first. When you've connected your own GitHub account, the merge shows as you on GitHub. **Merge** on the change's page in Code answers the card too.

## When repos are missing

A task whose folder has repos the agent can't get says why in the run, with a link to Plugins › GitHub. A chat says so only when it is about one of them: you named the repo, attached its folder, or the chat has worked in it before. The reasons:

- GitHub isn't set up on this server.
- GitHub isn't connected to this workspace.
- The app is suspended on GitHub.
- A repo isn't shared with the app anymore.
- The server's git proxy has no public address, so a run on your own server can't reach it.

A repo removed from the app's repositories on GitHub stays in Files, marked as not shared, until it is shared again or taken out.

## Self-hosting

A self-hosted server either links to Otterflo Cloud with GitHub on, or registers a GitHub App of its own. See [GitHub for self-hosted servers](../self-hosting/github.md).
