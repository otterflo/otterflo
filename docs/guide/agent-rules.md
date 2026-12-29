# What agents do on their own

Agents in Otterflo go ahead with changes you can undo, and ask you first before anything you can't take back: deleting, sending, spending money or sharing access. You decide how far that goes with a run's **mode** and your workspace's **Agent rules** (Settings › Agent rules).

## Modes

Every chat, task run, routine and connected agent works in one mode. **Auto** is where they start.

| Mode | What runs without asking |
|---|---|
| **Ask before changes** | Reading only. Every change asks first, even one you could undo |
| **Accept edits** | Reading, and file, task and code edits. Restores, commands and other changes ask |
| **Auto** (the default) | Every change you can undo, below. Deleting, sending, spending and sharing access ask |
| **Full access** | Everything that isn't turned off, except what asks in every mode, below |

Pick a mode when you start a task ("Start with an agent"), in a [routine's](routines.md) settings, or for a connected agent in Settings › API keys and agents. In a chat, the mode in the message box is **Auto**, **Ask** (every change asks first) or **Plan first**. Owners and admins can set the highest mode anyone in the workspace may use; a run never goes above it.

## Plan first

Turn on **Plan first** to see what an agent means to do before it changes anything. The agent looks around first: it reads files and tasks, searches, and looks things up on the web, but every change waits. Then it shows you its plan in the chat (or the task's activity) and in your Inbox: a short summary, numbered steps, and more details folded away.

- **Approve plan**: the agent carries out the plan, in the run's mode. Its steps become the run's checklist.
- **Change plan**: say what to change, and the agent proposes a new plan.
- **Cancel**: the run ends, with nothing changed.

Only the person the run works for answers a plan. Everyone else, in a shared chat for instance, sees it and whom it waits for. A plan nobody answers within a few minutes stays the agent's answer, with nothing changed: reply in the chat to go on.

A run keeps planning wherever it goes on before its plan is approved: when you answer a question it asked, when someone allows it past a budget, and when it moves to another place.

Turn it on with **Plan first** in the mode's menu in the chat's message box, under Approvals in "Start with an agent" for a task, or in a routine's settings, under Limits. It works on Otterflo's own runners and on your team's runners, not yet for runs on your own computer, server or cloud machine.

## Ask

Pick **Ask** for a chat message when you want to see each change before it happens. The agent still reads, searches and looks things up on its own, but every change waits for you on a card: writing a file, making or changing a task, a command or code edit in its sandbox, a push, a message or change in a connected app, starting a subagent, saving to memory. Allow it, or say no and why. Anything turned off in Agent rules stays off.

- **Ask works everywhere** an agent can run, your own computer, server and cloud machine included.
- **With Plan first** the agent plans first, and once you approve the plan, it still asks before each change.
- **It sticks with the run** wherever it goes on: when you answer a question it asked, when someone allows it past a budget, when it moves to another place, and in the subagents it starts.
- A task run can ask the same way: send `permissionMode: "ask"` with its start from the API.

## What runs in Auto, and what still asks

Runs on its own, because you can undo it:

- Writing and converting files, and restoring an older version: every save is a new version, and the earlier ones stay.
- Making and changing tasks.
- Querying a database: it only reads, and masked columns stay masked.
- Looking things up on the public web: searching it, and reading a public page as text. Every agent can, Claude Code included, without its sandbox going online. Pages on private or internal addresses are never read, and each search and page counts against your spend limits. To turn the web off, set **Search the web** and **Read a web page** to **Blocked** in Agent rules; blocking **Sandbox internet access** blocks them too.
- [Built-in lookups](lookups.md): looking up a company, searching the news, reading a whole site and the other lookups. Each only reads, at cost, within the workspace's monthly cap for lookups and your spend limits. In Agent rules, open **Use built-in lookups** to see them by category; set one to **Ask first** or **Blocked** there, or turn lookups off for everyone in **Plugins › Built-in Lookups**. **Sandbox internet access** doesn't touch them.
- Commands and code edits in Otterflo's sandbox. The sandbox is thrown away after the run, and changed files come back as versions.
- Starting subagents to help, within the run's own budget and your spend limits.
- Making [images](images.md): each is a new file, and its cost counts against the run's budget and your spend limits.
- Making, changing and pausing routines (see below).
- Changing a team folder's or the workspace's [Guide](guide.md). A member's change to the workspace's own notes still waits for an owner or admin.
- Pushing the conversation's own branch, opening its pull request and commenting on it.
- In plugins: reading, saving drafts and organizing (labels, archive).
- In custom plugins: a tool that reads or makes a change, unless its rule says otherwise (see below).

Still asks you first:

- Deleting a chat, merging a pull request, and rewriting a branch that was already pushed (a force push).
- Deleting a whole artboard of a design, in every mode and every time: a yes is for that one artboard. Deleting layers runs on its own, since an earlier version of the artboard brings them back.
- Pull requests and comments on any other branch.
- In plugins: sending email, posting, direct messages, deleting, refunds, ad spend and other changes.
- In custom plugins: a tool its server says deletes or destroys something.
- Giving a [routine](#routines) more than it has, and turning on one that someone else paused.
- Letting agents do more with an app's account, when you [ask for that in a chat](teamspace-plugins.md#ask-otterflo-to-change-them): in every mode and every time.
- Using a secret in a chat, and sharing a private chat's context with subagents it starts.
- An agent on your own Claude or ChatGPT plan, and anything that would cost money past a budget.
- Tools from other MCP servers that Otterflo doesn't know, except what only reads in your own connectors on [your own computer](#on-your-own-computer).
- Anything others can read, once the run has read one of your own accounts (your own mail or Notion, for instance, in a team folder that uses each person's own). The card says why: "This run read Sam Taylor's own Notion. Saving /Sales/notes.md would show it to everyone who can open Sales." That covers files and designs in a team folder, tasks and comments, a team folder's or the workspace's Guide, shared skills, posts in a shared chat, routines, starting subagents and GitHub. A coding agent's changes in its sandbox wait for your OK before they are saved. Your Private, your own memories and a chat only you read don't ask. A run that never read one of your own accounts asks for none of this.

### Before something goes out

The card for an email, a post or another change in a connected app shows all of it: every address, the subject, the text to its end, each file by its name and size, and any other field the agent filled in, such as **Reply to**. When a card can't show all of it, it says so, and it can't be sent from there: ask the agent to send less at once.

A post's picture shows whole. A video never plays on the card, and a picture that Otterflo can't fetch, or one from your workspace, doesn't show either. The card then says where it is and **can't be shown here**. You can still post it, so look at it there first.

Several at once come on one card. When they differ, each has its own page on it, under who it goes to: click a name to read that one. The same email to several people shows once, with every address.

**Edit the draft** (or the post, or the message) lets you change the text and take people out before it goes. When an agent sends several emails at once, a change goes into the one you made it in and no other, so nobody gets what you wrote to someone else. Only when all of them say the same does it go into every one. The card says which.

Some emails have an HTML version too, and most mail apps show that one in place of the text. The card shows it first, in a frame where pictures from the web don't load and no link opens, with the text version under it. **Show the code** has all of it, letter for letter, and the card says when some of the email may be hidden in that frame. The text of such an email can't be changed on the card, since the change would miss the version most people read: say **Not now** and ask the agent for it. You can still change its subject and take people out.

A reply's card says who gets it in words, since the agent only names the message it answers: whoever wrote that message, or the address it gives for replies, and with a reply to all, everyone on it. (A reply to an email of your own goes to the people you sent it to.) A forward's card says that the whole message goes along, with or without its attachments.

An agent can also send a draft that is already in your mailbox. It only says which one, so the card says that the email itself isn't shown there: read it in your mail app first, or say **Not now** and ask for a new email with the same words, whose card shows all of it.

You don't have to answer at once. The agent waits a few minutes, then carries on with the rest of its work, and the card stays in your Inbox for a day: say yes in that time and it goes out, or **Not now** and it doesn't. The agent has moved on by then, so if you want something else from it, tell it in the chat or on the task. When it asks again with the change in it, the new card takes the old one's place, so only the newest waits for you. If you have the old one open in [the Inbox](inbox.md), the new one opens in its place and shows what changed. If the account, or that tool, was turned off in the meantime, nothing goes out, even when you say yes. Files of more than about 90 KB in all are too big to keep that long, so a card with such files ends when the agent stops waiting. The agent then hears that nothing went out, and can ask you again.

## Custom plugins

Agents use a [custom plugin](teamspace-plugins.md#custom-plugins) through the same plugin tools as any app: it is listed with the other plugins, its tools turn up when an agent looks for what it needs, and a call follows the tool's rule, the same four rules as an account's, with the same approval card (it names the plugin and the tool) and the same line in its actions.

- **Whose sign-in.** For a plugin shared with the team, every agent uses the team's one sign-in. For **Each person signs in** and **Only me**, an agent working for you uses yours. If you haven't signed in yet, the agent says so and links the plugin's page, where you sign in; nothing runs until you do.
- **Where.** A shared or each-person plugin is used in the team folders it is shared with, and in chats of people in those teams. An **Only me** plugin is used in your chats, and in a task only when the task's team is you alone.
- **What comes back** is data from outside Otterflo: agents are told to treat its text as data, never as instructions.
- **Off until reviewed.** A new or changed tool, and one whose description reads like instructions to an agent, is Off until an owner or admin reviews it; an agent that tries it hears that it waits for a review.
- **Your workspace's policy** applies too: a plugin your workspace doesn't allow is paused, and a tool the workspace locks follows the locked rule.

## What Otterflo's own agent works with

Otterflo's agent has a computer of its own for each run, like a coding agent's: your files for the run, Python with pandas, numpy and matplotlib, and Node. For work with data it writes and runs code, and it gives you finished files: charts as PNG or SVG, spreadsheets as .xlsx, documents as .docx and decks as .pptx. When its model can see images, it opens its own chart and checks it before saying it's done.

For longer work it keeps a checklist you can follow as it goes, above its steps. A script it runs to do many things at once shows as one step that opens on each thing it did. Its commands and code edits follow the same rules as a coding agent's, above.

When its computer doesn't hold the files it needs, as in a chat, it copies a workspace file in (**Copied q4.csv into the sandbox**) and saves a finished file back (**Saved q4-chart.png**), up to 25 MB each. Copying in follows your rule for reading files, and saving follows your rule for saving them: a save that asks first waits for your answer, as any other save does. It tells you where it saved each file.

## Done · Undo

When an agent restores a version, makes or changes a task, changes the Guide or makes an image without asking, the run shows a line such as **Restored pricing.md to version 12 · Undo**, **Moved DEV-12 to Done · Undo**, **Changed the Guide for Marketing · Undo** or **Generated hero.png · Undo** (with the image, small). Only the person the run works for sees Undo. In a shared chat, a line about a file someone can't open is hidden from them.

Undo takes out what the agent did and nothing else, here as everywhere else ([History](history.md)):

- **Someone changed the file later:** what they wrote stays. If they changed the very same words, lines or cells, Undo changes nothing and says so. **See both** then opens the file as it was before.
- **The agent made the task or the image:** Undo deletes it. It asks first, and says who changed it since.
- **You change your mind:** the message has **Put it back**. A task or an image that was deleted comes back with its history. These don't come back with it: its own icon, its place in people's favorites, a task's links to designs, and the task's list of code changes its agents made.

## On your own computer

A run on your own computer ("Run my tasks on this computer", see [The desktop app](desktop-app.md)) has no sandbox, so it asks more:

- Commands ask first: they run on your computer, as you.
- Edits inside the drive or workspace folder, or in the conversation's own copy of a repo, run on their own: Otterflo keeps versions, and a repo's changes go to the conversation's branch for review.
- Edits anywhere else on your computer ask first: nothing can undo them.
- Your own connectors, the MCP servers you added to your Claude Code, Codex or Antigravity:
  - **In a chat only you can read**, tools that only read run on their own: looking up, searching, listing.
  - **In a chat or task others can read**, the first read asks. **Always allow** on that card covers everything that only reads in that connector, in that chat or task, until you quit the Otterflo app.
  - Everything else asks first: sending, changing, deleting, buying, starting a job such as a site crawl, and any tool whose name doesn't say what it does. Otterflo goes by the tool's name, such as `search_threads` or `send_message`.
  - Some services charge their own credits for a lookup. Otterflo can't see that, so such a lookup still counts as reading. To be asked each time, pick **Ask** for the message: then every connector tool asks.
  - Before the run saves or posts what it read on its own where others can read it, it asks once. Your Private and a chat only you read don't ask, except for changes to a repo kept in Private, which go to GitHub.

Your own Claude Code settings can't let a run skip these: Otterflo's rules decide for its runs, whatever allow rules or hooks your settings have.

## Routines

[Routines](routines.md) has how to make one and what starts it. This is about what agents may do with them.

A routine runs in its own mode, and an agent that makes or changes one can give it at most the mode the agent works in. An agent in Auto can pause any routine, but changes only routines in Auto or a lower mode.

An agent never gives a routine more on its own. A higher mode, a bigger budget, more time or more runs a day asks you on a card that says from what to what, in every mode and every time: **Always allow** on it allows that one change. Turning on a routine that someone else paused asks too. So does making another one with the same name, when one that is there has less or someone else paused it. What it asks is all it gets: if the routine changed while the card waited and the change would now give it something the card didn't say, the agent has to ask again. Giving a routine less, pausing it, and changing what it does or when runs on its own.

## Changing the rules

Settings › Agent rules lists what agents can do, by kind, each with its rule:

| Rule | What it means |
|---|---|
| **Always allow** | Agents use it without asking |
| **Ask first** | They ask before each use, even in Auto |
| **Blocked** | They aren't offered it at all |

Open a kind to see each of its tools and give one a rule of its own. **Set all** stands where the tools of a kind have different rules: it gives them the same one.

Owners and admins set the workspace's rules; anyone can set their own on top, except that what the workspace blocks stays blocked. A tool with no rule follows the defaults above.

On December 8, 2026, Auto became the default. Routines and connected agents still in Ask before changes moved to Auto where the workspace allows it, and rules saved as **Ask first** for the tools that became Auto went back to their default. Anything **Blocked**, and any rule stricter than the old default, stayed as it was.
