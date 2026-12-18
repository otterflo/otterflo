# Pull requests in Otterflo

Every pull request of a repo in your Files opens as a page of its own, beside your chat or in Home: its description, its files with line comments, its checks, its reviewers and the merge box. GitHub stays the record: what you do here happens on GitHub.

## Where to find one

- Under a chat, the branch strip's pull request (#318 · Open · Checks passing).
- On a task's Code tab, **Pull request #318**.
- In a repo's page, each open pull request.
- On a **Merge #318?** card, the pull request's title.

The page has four tabs: **Conversation**, **Files**, **Checks** and **Commits**. Its address names the tab, so a link to `…/pulls/318/files` opens Files.

## As you, or through Otterflo's app

When you've connected your own GitHub account (Settings › Connected accounts), your comments, reviews and merges show as you on GitHub. Without it:

- Comments still go, through the workspace's GitHub app, signed "Alex Morgan via Otterflo".
- **Approve** and **Request changes** need your own account.
- Editing, closing, resolving threads, asking for reviews, updating the branch and merging go through the app only for the conversation's person and for owners and admins.

The draft comment box and the **Review changes** button say which it will be: "Shows as you on GitHub" or "Shows as Alex Morgan via Otterflo".

## Files and review comments

- Check **Viewed** on a file you've read. A file that changes again shows as changed since you viewed it.
- Hover a line and press **+** to comment on it; drag over lines for a range. **Comment** posts it now. What you type is kept as a draft, so **Review changes** can send it with your review ("Adds 1 draft comment").
- Reply in a thread, and **Resolve** it once it's fixed. Resolved threads fold away.
- **Review changes** sends a summary with **Comment**, **Approve** or **Request changes**.

## The description

The pull request Otterflo opens for a task or a chat gets a title and description written by AI from the run and its changes, billed like other AI use; if that can't happen, it opens with the run's summary. A line above the description says how it was written. **Edit** changes it; **Rewrite with AI** writes a new one you can **Use**, **Try again** or cancel. Nothing is saved until you use it.

## Checks

The right side lists each check with how long it took. A failed GitHub Actions job shows the end of its log on the Checks tab. **Fix with Otterflo** asks the pull request's task or chat to fix it: the agent's run gets the check and its log.

## Merging

The merge box offers only the methods the repo allows (squash, merge commit, rebase), and remembers the one you last used. It says what's in the way:

- **Checks running**: wait, or turn on **Merge when checks pass** when the repo allows auto-merge.
- **A required check failed**: **Fix with Otterflo**.
- **Waiting for an approval** or **Changes requested**.
- **This branch is behind**: **Update branch** brings the base's new commits in; checks run again.
- **Conflicts**: **Ask Otterflo to fix** merges the base in, fixes the conflicts and pushes, when the pull request belongs to a task or chat. Otherwise **Open in GitHub**.

Otterflo never merges on its own. **Close pull request** closes it; **Reopen** opens it again.

## What agents can do

Agents answer review comments where they were made: they list the threads, reply ("Fixed in 3f2a1c9."), and resolve a thread once it's fixed. They can also change the title or description and update the branch. On their own conversation's pull request this runs without asking; on any other it asks first, and updating a branch by rebase asks, as rewriting a pushed branch does. See [What agents do on their own](agent-rules.md).
