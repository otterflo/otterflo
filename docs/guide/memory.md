# Memory

Otterflo remembers short facts from your work, so agents don't ask twice: "Launch day is December 29, 2026.", "Captions use sentence case, never Title Case.", "Alex wants weekly updates as three bullets, no tables." Each fact says where it came from, who confirmed it and since when it has been true. You see all of it in the Guide, under **What agents remember**, and you can change or forget any of it.

The Guide's notes are rules agents always follow. Memories are facts agents use when they help with the task at hand. When the two disagree, the Guide's notes win.

## Where memories live

Memories are plain files called `MEMORY.md`, one fact per line, next to the notes they belong with. Whoever can open the file sees its memories, and nobody else.

| Where | File | Who sees it |
|---|---|---|
| **The workspace** | `/MEMORY.md`, kept by Otterflo and shown in the Guide after How we work | Everyone in the workspace, clients included. Owners and admins change it; everyone else uses **Suggest** |
| **A team folder** | `/Fernway/MEMORY.md`, at the top of its folder | Everyone who can open the team folder |
| **A project** | `MEMORY.md` beside the project's `project.md`, such as `/Fernway/Projects/Spring launch/MEMORY.md` | The same people as its team folder |
| **Just for you** | `/Private/MEMORY.md` | Only you. Owners and admins never see it |

A `MEMORY.md` anywhere else is an ordinary file. Move a project to another team folder and its memories go with it, to that team folder's people.

## How Otterflo learns

- **After a chat or task goes quiet,** Otterflo reads what changed and saves what is worth remembering for later work: how people like things done, decisions and dates, who does what and when, conventions. It skips small talk, one-off details, and anything already in the Guide or in memory.
- **Agents can save a fact while they work,** with the `remember` tool, when you tell them something worth keeping.
- **You can add one yourself:** **Add**, beside What agents remember in the Guide.

Every save says what happened, where it was learned: "Remembered for Fernway: Launch day is December 29, 2026 (was December 15) · Undo". **Undo** forgets it at once. Undo works for anyone who can change that file, and for 7 days for the person whose work it came from.

### Ask first

Saves are automatic. An owner or admin can switch a team folder (with its projects) or the workspace to **Ask first** in Settings › Memory. Then what Otterflo would save waits under **Suggested** in the Guide and in the Inbox, with **Add** and **Not now**. Anyone who can change the file may answer. Your own memories never ask.

## In the Guide

- **What agents remember,** for the workspace, on each team folder's own part (with its projects), and under Just for you. Each fact shows who it is from and since when, the newest first. Point at one for **Undo**, when an agent saved it in the last 7 days, and **···**: **Edit**, where it came from ("Open Launch timing"), and **Forget**. Your own add **Share with Fernway** and **Make it an instruction**.
- **What agents remembered lately** is in the Guide's history too: click the time at the top. Each one says where it holds and where it came from, with **Undo** and **Edit**.
- **Add** opens a small window: pick where it goes (How we work, a team folder or one of its projects, or Just for you), write the fact in one plain sentence, and save with ⌘↵. A member's fact for How we work goes to the owners and admins as a suggestion. Something that looks like a password or key is refused there and then: keep secrets in Settings › Secrets.
- **Edit**, or a click on the fact, opens the same window, with who saved it and where it came from. When a date or number changed, leave "It changed (keep the old one in Past)" checked: the old fact moves to Past.
- **Past,** at the end of the list, keeps facts that stopped being true, with when they were true ("Nov 2 to Dec 8"). Facts are never overwritten. **Restore** makes one current again.
- **Forget** takes a fact out of the file and out of every agent's reads now, with **Undo** for a moment and **Restore** under "Forgotten in the last 30 days". Otterflo doesn't learn a forgotten fact again. The file's history still has it.
- **For Agents** shows each `MEMORY.md` as agents read it, with the hidden details of each line.

Where a fact came from shows only to people who can open that place: others see "From a chat", with no title or link.

## What stays private

- **A fact learned in a private chat stays yours.** It is saved to your own memory, with **Share with Fernway** when it is about a team folder. A chat shared with only some of a team folder's people works the same way: nothing reaches anyone who couldn't read the chat.
- **What an agent learned from your own accounts** (your Gmail, a plugin your team folder uses **Each person**) or your Private files is yours for good, marked with a lock: "Only you can see where this came from."
- **Your own memories load only where only you read.** In a chat you share and in tasks, agents don't get them, and people you share a chat with never see them.
- **Never stored:** passwords, keys, tokens and codes, and facts about people's health, money, pay or job changes. A key pasted into a `MEMORY.md` is never shown to an agent, and the Guide offers to forget it.

## What agents get

At the start of each chat or task, an agent gets the facts for where it works, picked for the task within a small budget: the workspace's, its team folder's and project's, and yours when only you read the chat. For more, or for what used to be true, it uses the `recall` tool, which searches memories and the history you can open (files, tasks, chats and task runs' summaries) and links what it found. Agents never forget anything themselves: asked to, they link the memory so you can forget it.

## In Files and Finder

`MEMORY.md` files show in Files, in Finder and in your own editors like any file, with version history. Files shows a bar above one, "What Otterflo remembers for Fernway · Open in the Guide", and hides each line's details. Edit the words freely: Otterflo keeps the comment at the end of each line. Agents change memories only through `remember`, never by editing the file.

## Settings › Memory

- **Memory** (owners and admins): turn memory off and agents stop loading and saving it. The files stay as files.
- **Learn from chats and tasks:** off stops Otterflo reading chats and tasks; people and agents can still add.
- **When Otterflo learns something,** for the workspace and each team folder: **Save it** or **Ask first**.
- **Learn about me** (yours): off, Otterflo saves nothing about how you like to work unless you add it.
- **Forget everything,** for the workspace, a team folder, a project or just you, after a confirmation that says how many facts go. You can restore them from the file's history.

Learning needs a model: without one, Settings says "Learning needs a model. Add one in Settings › Models." Your own adds, Share, `remember` and `recall` work without one.
