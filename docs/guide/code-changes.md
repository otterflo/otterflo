# What agents changed

Every time an agent works in a repo, Otterflo keeps what it changed, turn by turn, so you can read the diff in the chat, see the whole branch on the task, and undo a turn you don't want. It works for every agent that runs in an Otterflo sandbox or on your team's server. See [GitHub](github.md) for how agents get their branch.

## In a chat

Under an agent's answer, a card shows what that turn changed in each repo: the repo and its branch, how many files, and the lines added and removed, with a row per file. Under it, the branch strip says whether the branch is on GitHub, how its checks went, and opens or links its pull request. In a shared chat, you see them for the repos whose folder you can open.

Click a file to open the changes panel beside the chat, at that file:

- **This turn**: only what this answer changed, every file stacked, with "1 of 3" and arrows to move between files (or `]` and `[`).
- **Whole branch**: everything the branch changes against its base. Before the branch is pushed it says "Includes changes not on GitHub yet".
- **Commits**: the branch's commits, newest first. Open one to see its diff.

**Unified** shows old and new lines together; **Split** puts them side by side. Your choice is kept on this device.

## On a task

A task with a branch has a **Code** tab beside Overview and Activity. It shows the branch against its base, its pull request and checks, and three views:

- **Whole branch**, with the changed files as a tree on the left.
- **By turn**: each turn of each run, with its agent and when, and what it changed.
- **Commits**.

Check **Viewed** on a file once you've read it. It stays checked until the branch changes that file again. A dot marks files and commits that are new since you last looked at the branch.

## Undo this turn

**Undo this turn** in the changes panel takes back what one turn changed in one repo. Only the person the run worked for can press it, and not while a run is going in the conversation: wait for it to finish, or stop it.

- **Not pushed yet:** the turn's changes are dropped from the agent's checkout before its next run. They never reach GitHub.
- **Pushed:** Otterflo adds a commit that reverses the turn and pushes it, "Undo "Add a Retry-After header…"". Nothing else changes, and GitHub's history is never rewritten.
- **Later changes touched the same lines:** the undo can't apply on its own. Choose **Ask Otterflo to fix** and the agent undoes it by hand, keeping what came after.

Each turn can be undone once. To bring undone changes back, ask the agent.

## What isn't shown

- Lock files, generated and minified files, and very large files show collapsed, with their line counts. Binary files say "Binary file changed".
- Runs on your Mac don't record their turns yet: their changes show under Whole branch once they're pushed.
- A month after a branch's pull request is merged or closed, Otterflo stops keeping the text of its turns. The counts stay, and pushed turns are read from GitHub again.
