# Code

**Code** in the left menu is where you read and merge what agents and people change in your repositories. Every change has one page: what it does, what changed, whether its checks passed, and one button for what comes next. GitHub keeps the record, so what you do here happens on GitHub too.

Code needs a repository. An owner or an admin connects GitHub and adds repositories to your team folders: see [GitHub](github.md).

## Find a change

The side panel has the lists at the top and your team folders under them.

- **+ New change** starts one: a new chat about a repository, with the cursor in its message box. With more than one repository, it asks which first. Say what should change, and the agent works on a branch of its own.
- **Open changes** has every open change in the repositories you can open, the newest first: what agents made and what people opened on GitHub. The menu at the top right shows one repository only.
- **Merged** has what was made in Otterflo and merged.
- **Repositories** has the repositories themselves, each with [a page of its own](#a-repositorys-page).
- **Team Folders** has each repository in its team folder, with up to five of its open changes. Click a repository's name for its page, or the arrow beside it to open it in place.

What stands beside a change's name:

| You see | What it means |
|---|---|
| **Waiting for you** | Its agent needs an answer from you |
| Moving dots | Its agent is working on it |
| **Ready** | GitHub says it can be merged now |

When GitHub hasn't said whether a change can be merged, there is nothing beside it.

A change an agent hasn't opened a pull request for yet is in the list only for the people who can open its chat or task. Everyone else sees it once it's a pull request on GitHub, without the name of the chat it came from.

Changes also open from where they were made: the card under an agent's answer, the line over a chat's message box, the **Code** card on a task, and the title on a **Merge #214 …?** card.

## A change's page

From top to bottom:

- **Its name**, its repository, who it's by and when it last changed.
- **What it's for**: the start of its description. **Read more** has the rest, and says who wrote it.
- **What changed**: a row for each file. When Otterflo wrote the description, a row says in a few plain words what changed in that file. A file that changed again since shows its name. Click a row to read its lines in place. **See the code** opens them all.
- **Its checks**, in one line. Click it for each check, how long it took, and the end of a failed one's log. Without a check there is no line.
- **Who looked at it**, and **what happened**: reviews, comments and commits, as GitHub has them.
- **Where it came from**: its task, or its chat for the people who can open that.

A change you click in a list opens with the chat it came from beside it. **From the chat …** on the page opens that chat any time.

**More detail**, in your workspace's menu, adds the change's number, its branch (a click copies the name) and the first file's lines.

## Ask for a change

Point at a file, a line or a check and click **Ask about this**, then say what should be different. The page says who gets it:

| The change came from | Who gets your words |
|---|---|
| A chat you can write in | The agent in that chat, which goes on with the same branch |
| A task | The task's agent. Your words become your comment on the task: "Otterflo goes on with DEV-12" |
| Someone else's chat, or a person | A new chat of yours about the change. Its agent can explain it. To change something, it makes a branch of its own |

While its agent works, the page says **Otterflo is still working on this**, with **Stop**. Pointing at something never sends anything by itself.

## Read all of the code

**Review the code**, in **···**, has every line on a page of its own.

- **All changes** has every file, one under the other. **By turn** shows what each of the agent's answers changed, for the people who can open its chat or task. **Commits** shows one commit at a time.
- **Unified** shows old and new lines together, **Split** side by side. Split needs a wide page.
- Check a file off as **viewed** once you've read it. It stays checked until the file changes again. A dot marks what is new since you last looked.
- `]` and `[` go to the next and the previous file.

### Comment and review

Point at a line and press **+** to comment on it, or drag over several lines. **Comment** sends it now. What you write stays a draft until then, and only you see it.

**Review** (⌘↵) sends your review with your drafts: **Comment**, **Approve** or **Ask for changes**. Answer a comment under it, and **Resolve** it once it's done.

## Merge it

The filled button at the top of a change's page is what comes next. ⌘↵ presses it when the cursor is on the page.

| Button | When it's there |
|---|---|
| **Merge** | The change can be merged. It asks you first only when there is something to know: a check that isn't required failed or is still running, the checks couldn't be read, or an agent is still at work on it |
| **Merge when checks pass** | Checks are still running, and the repository allows it |
| **Fix with Otterflo** | A required check failed, or the change and the main branch change the same lines. The agent of its task or chat gets what went wrong |
| **Update branch** | The main branch has newer commits that the repository wants in first |
| **Review** | Someone asked you to look at it, or it needs a review you can give |
| **Ask for a review** | The repository wants a review first |

A white button leads to GitHub: **Connect GitHub** when it takes your own account to merge, and **Open on GitHub** for what only GitHub can do, such as marking a draft as ready.

**How it merges**, in **···**, has the ways the repository allows: squash and merge, a merge commit or rebase. Otterflo remembers the one you pick.

An agent never merges on its own. It asks you with a card, **Merge #214 …?**, and the change's page says **Waiting for you**. **Merge** on the page answers it too.

## What else you can do

**···** on a change's page has the rest:

- **Send a review…**, **Ask for a review…** and **Write a comment**.
- **Edit title** and **Edit description**. **Rewrite description with AI** writes a new one, with new words for each file, billed like other AI use. Nothing is saved until you use it.
- **Watch checks and comments**: while it's on, a failed check, a review or a conflict goes to the change's agent by itself ([GitHub](github.md#watching-and-fix-the-failing-check)).
- **Close without merging**, and **Reopen**.
- **Take it back**, once it's merged: it writes the request in a new chat's message box, for you to send. An agent then makes a change that reverses it.

What you can't do is gray, and the menu says who can.

## Undo what one answer changed

An agent's work is kept turn by turn, one turn for each of its answers. To take one back, open **Undo** in the **···** of the card under the answer, or **By turn** on the change's review page and **Undo this turn**. Only the person the agent worked for can, and not while an agent is working in that chat or task.

- **Not on GitHub yet:** the turn's changes are dropped before the agent's next run. They never reach GitHub.
- **On GitHub:** Otterflo adds a commit that reverses the turn. Nothing else changes, and history on GitHub is never rewritten.
- **Later changes touch the same lines:** the undo can't do it alone. **Ask Otterflo to fix** has the agent take it back by hand and keep what came after.

A turn can be undone once. To bring its changes back, ask the agent.

## A repository's page

Click a repository's name in Code, or open its folder in Files. Both show the same page, with a switch for its three parts:

- **Code**: the files at a branch, with the folder's README under them. The menu above them has every branch, whose it is and its pull request. On a branch, a line says how far ahead of the main one it is and leads to its change. Files are only for reading. In Code one opens in the page, in Files in a tab of its own, and the lines its branch added have a green edge.
- **Pull requests**: everyone's, 25 at a time, with how many are **Open** and **Closed**. Search and sort them, or show only some of them: **Needs your review** (it takes your own GitHub account), **Yours**, **From agents**, **Checks failing**, one **Author**'s, or by their **Checks**. Click what you picked again to see all of them.
- **Branches**: what tasks and chats work on, then the others. Each says whether it's on GitHub yet, and its pull request. Click one for its change, or choose **See its files** in its **···**. The branch of a chat you can't open is there once it's on GitHub, and doesn't say which chat it's from.

**New change** starts a chat about the repository. **···** opens GitHub at what you're looking at, copies a link to it, and leads from Code to Files and back.

## Private files

Most repos need files git skips, such as `.env.local` with the keys the app starts with. They're only on your computer, so agents don't have them. In the [desktop app](desktop-app.md), you can let agents on this computer use them.

1. Open the repository's page and choose **Add private files**, under its files. Otterflo lists the ones in your copy whose names say they hold keys or settings, with what each one is, such as "12 keys". Folders such as `node_modules` and `dist` are left out. **Choose another file** adds any other file git skips.
2. Tick the ones agents need. Files whose names say they hold live keys, such as `.env.production`, start unticked.
3. Pick what they're for, such as **Tasks and chats here**, and choose **Add**.

They show in the list of files with **Private** beside them, only to you and only on this computer. Click one for the names of its keys, what may use it, **Show in Finder** and **Take out**. No value ever shows there. To change one, edit your own file: agents get the new one the next time they start.

When an agent in a chat says it needs one you haven't added, the chat offers to add it. **Add it** lets the agent carry on. **Not now** stops the chat from asking for that file again.

What happens with them:

- **Your file is never changed.** Each task and chat works with a copy in its own checkout. If an agent changes its copy, yours stays as it is.
- **Otterflo never uploads or commits them.** A push that would carry one, or a key out of one, is refused.
- **Keys are hidden in what agents write.** A chat says `[secret: STRIPE_SECRET_KEY]` in place of the key.
- **The agent works with the real file.** The code it starts reads your keys, and if the agent opens the file itself, its model reads it too, as with any file it opens. Keep to keys for development.

Agents in Otterflo's cloud don't have private files, and neither do routines, which never run on your computer. For private npm packages there, see [Packages a repo needs](github.md#packages-a-repo-needs).

## As you, or through Otterflo's app

With [your own GitHub account](github-account.md) connected, your comments, reviews and merges show as you on GitHub. Without it:

- Comments go through the workspace's GitHub app, signed "Alex Morgan via Otterflo".
- **Approve** and **Ask for changes** need your own account.
- Merging, editing, closing, asking for reviews, resolving comments and updating the branch go through the app only for the person the change was made for, and for owners and admins.

Under each comment you write, a line says how it will show.

## What agents do by themselves

Agents answer comments where they were made and resolve them once they're fixed. They can also change a change's title or description and bring in newer commits. On their own change this runs without asking. On any other it asks first, and so does anything that rewrites a branch that is on GitHub. See [What agents do on their own](agent-rules.md).

## What isn't shown

- Lock files, generated files and very long files start closed, with how many lines changed. A binary file says so.
- The agents on your own Mac don't keep their turns yet: their changes show under **All changes** once they're on GitHub.
- A month after a change is merged or closed, Otterflo stops keeping the text of its turns. What is on GitHub is read from there.
