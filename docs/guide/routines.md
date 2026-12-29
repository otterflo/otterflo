# Routines

A routine is work an agent does by itself: every weekday at 8:00 AM, when a file or a task changes, when an email arrives, or when another app calls it. **Routines** in the left menu has all of them.

## Ask for one

Say what should run on its own and when, in a new chat: "Every Monday at 9, send me a summary of last week's sign-ups." The agent makes the routine, and that chat becomes the routine's own: every run writes its answer there. Asked for in the middle of another conversation, the routine gets a chat of its own.

**+ New routine** in the side panel (or C) opens a page with a line to type it in. Under the line are three common ones to start from, and **Set it up yourself** for the settings. The keys 1 to 4 open these four.

To change a routine, ask too. The chat beside its page is the routine's own. **Ask about this**, at a line of its instructions, at what starts it, at a lane or at one of its runs, puts that part in the message box: say what should be different and send it. The page shows the change right away. A start by email or from GitHub, lanes and who checks it are yours to set, in [All settings](#all-settings). Some changes ask you first, on a card: see [What agents do on their own](agent-rules.md#routines).

## A routine's page

- **On**, at the top right, pauses it and turns it on again (P). **Run now** (⌘↵, Ctrl+Enter on Windows and Linux) starts it once, also while it's paused.
- **When it runs** is under its name, with its next time. Click it to change it.
- **Its instructions** are what the agent reads at the start of every run. Click them to edit them.
- **What it writes** is the answer of its last run. A routine that makes tasks says **What it makes** there, with the task.
- **Past runs** has every start: what came of it, what was skipped and why, and what failed. Click one to see what it wrote. **See all** has the older ones, up to 500.
- **Details** has who it works for, its agent and mode, how often it ran today, and its runs and what they cost this month.
- **The time at the top** opens its history in the chat's place: each change with who made it, a person or an agent, and **Undo just this**.

**···** at the top has the rest: its chat, **Add to Favorites**, **Copy link**, **All settings** (E) and **Delete**.

## What starts it

One routine can start in up to five ways.

| Start | What it means |
|---|---|
| **Schedule** | Every few hours, on the days you pick at a time, or by a cron expression, in the time zone you choose |
| **File or task** | When one is added, changed or deleted in the routine's folder, or when a task moves to a status. What changes within a minute is one start |
| **Email** | When an email or a reply arrives in an account the folder can use, only for the ones that match if you say which |
| **GitHub** | When someone comments on a task's pull request, or its checks fail. The run goes on with that task |
| **Webhook** | When another app sends a signed request to the routine's address. **Set up**, beside the address, says how. Its secret is shown once |

What a routine changes itself never starts a routine.

A start doesn't always become a run. Past runs says why:

- **Its last run was still going.** One run at a time.
- **Its chat was busy.** Someone was talking to an agent there. It waits up to an hour and starts once the chat is free.
- **Its runs for the day were used up.** That is 24 a day unless you set another number. The count starts again at midnight UTC.
- **A budget was spent.** Yours, the team's or the workspace's.

## All settings

**All settings** has everything in one place: the folder it works in, its starts, its agent, model and mode, a budget for each run and how many runs a day. **What to expect**, at the end, adds up the most it can cost in a day.

**Each run** either writes in the routine's chat, or makes a task and starts it.

**Lanes** are for the same work in several folders, such as a report for each client. Every start makes one task per lane, in that lane's folder. If you have copies of a routine that differ only by their folder, the list of routines offers to combine them into one with lanes. The copies are kept, paused.

### Who checks it

What a routine makes just lands: nothing waits for a yes. If somebody should look first, name them under **Who checks it**. This is for routines that make tasks.

- Each task then waits in that person's Inbox, and on the routine's page, until they choose **Looks good**. That moves the task from In review to Done.
- **By** a time you set, it is late. If you named somebody after **else**, it goes to them then.
- A lane can have somebody of its own.

## Who it works for

A routine works as its owner: it can open what they can open, what it asks comes to their Inbox, and its runs count against their budget.

- **Everyone who can open its folder** sees the routine, its history and its past runs. What it writes in its chat is its owner's, until they share the chat.
- **Only its owner** changes it and runs it.
- **Owners and admins of the workspace** can pause it, turn it on, delete it, or take it over. **Take over** (T) makes it theirs. It stays paused until they turn it on.

## When it pauses by itself

A routine pauses after three failed runs in a row, when its owner leaves the workspace or can't open its folder any more, and when an account it uses is disconnected. The Inbox says so, and the routine's page says what to do. Times that pass while it's paused aren't made up for.

Deleting a routine takes its history and its past runs with it. What it wrote and the tasks it made stay.
