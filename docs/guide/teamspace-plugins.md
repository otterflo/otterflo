# Plugins in a team folder

Open **Plugins** to see every app you can add and the ones your workspace connected. **All** starts with what is worth connecting now, such as an app your agents asked for, then the built-in lookups, what is popular and every other app. **Connected** lists what is connected. Search by name, or pick a category from its menu.

Choose **Connect** beside an app to connect it right there, or open the app to see what agents can do with it first. If you see **Ask an admin**, an owner or admin needs to help. **+ Add a custom plugin**, at the top of the side panel and in the page's **···**, adds an MCP server your team uses (see [Custom plugins](#custom-plugins)).

## What agents may do with an account

Each connected account has its own rules, one for each kind of thing it can do (reading, sending, deleting and so on), and you can set any single tool apart from its kind. An owner or admin, or you for your own account, can change them on the account's page, under **What agents can do**: click a rule to pick another. **See all** lists every tool, and **Set all** beside **Reads** or **Changes** sets that whole part at once.

| Rule | What happens |
|---|---|
| **Always allow** | Agents use it without asking. |
| **Allow in Auto** | Agents use it without asking in Auto mode, and ask first in every other mode. |
| **Ask first** | Agents ask before each use, in Auto mode too. |
| **Blocked** | Agents can't use it. |

Changing budgets and spend never happens on its own: it asks first or is blocked. While nothing is connected, the app's page shows the rules a new account starts with.

When a rule changes, the page says what it was and what it is now, with who changed it. **History**, the clock at the top of the page, lists every change of its rules, and you can undo one there.

An account's page also says who can use it (the button beside its name, such as **Used by everyone**), what agents did with it lately and, further down, the routines it can start. With more than one account of an app, its name at the top of the page opens a menu of them. **···** has **Use in a new chat**, **Rename**, **Sign in again** and **Disconnect**.

The side panel lists each team folder with its plugins' icons; click one for what that team folder can use. **Shared with everyone** is what is connected for the whole workspace, and **Private** what only you can use.

### Ask Otterflo to change them

You can also ask for it in a chat: “Let agents post in Acme Slack without asking”, or “Block deleting in Acme support inbox”. It works for every account whose rules you can change yourself.

- **Letting agents do more asks you first**, on a card, in every mode. The card names each rule with what it is and what it becomes, such as **Post and reply: Ask first → Always allow**. Only you can answer it, and a yes is for that card alone.
- **Making a rule stricter** is done at once, unless the chat asks before changes.
- **If the account changes while the card waits**, in its rules, its name, whose it is or your workspace's policy, your yes changes nothing and Otterflo says so. Ask again if you still want it.
- **A rule holds for the whole account**: every agent and routine, and everyone who can use it. There is none for one channel, one day or one agent.
- **What still asks:** Otterflo says so when something else keeps asking, such as your workspace's policy, a tool with a rule of its own, or a chat set to **Ask**.

Only a message you write in a chat can do this: not a comment, **Ask Otterflo to fix**, a routine, a task's agent, a subagent, an API key or an agent you connected, such as Claude Code. Who can use an account, connecting one, and the rules of a custom plugin are changed on its page.

## Custom plugins

A custom plugin is an MCP server your workspace adds itself: your own tools, or a service's server that isn't in the catalog. Agents use its tools under the same four rules as every other plugin. Custom plugins show a plug, and stand before the other apps under **Custom plugins**.

### Add one

1. Choose **+ Add a custom plugin**, in the side panel or in the **···** of the **Plugins** page.
2. Stay on **On the web**. (**On this computer** adds a server the desktop app starts, for agents on that computer only; open the desktop app to add one.)
3. Paste the **Server address** and choose **Check server**. Otterflo finds the server's name, how it signs in (**None**, **A key** or **Sign in**) and its tools. For a server that takes a key, pick **A key**, paste it and check again.
4. Change the **Name** if you like: one line of up to 60 characters, not the same as another plugin's here.
5. Under **Whose sign-in agents use**, pick **Shared with the team** (you sign in once, and the folders you pick use your sign-in), **Each person signs in** (agents use the sign-in of whoever they work for; people connect theirs when an agent first needs it) or **Only me** (only agents working for you). Under **Who can use it**, every team folder you're in starts on (all of them for owners and admins); take out the ones that shouldn't have it.
6. Each tool starts on a rule from what the server says it does: reads are **Always allow**, changes **Allow in Auto**, deletes **Ask first**. Change any of them, then choose **Add plugin**.

Some servers list their tools only after a sign-in. Choose **Sign in to …** to sign in in a new tab and see the tools here, with **Signed in as …** and how many. Or choose **Add without seeing its tools**: they appear when the first person signs in, and stay **Blocked** until an owner or admin reviews them.

If your workspace allows only approved plugins, a member's button says **Ask to add …**: an owner or admin approves it first, and then the plugin is there to add.

### A custom plugin's page

Open it from **Plugins** or from the side panel. The page is like an account's: its address, who can use it, every tool under **Reads** and **Changes** with its rule, and **History** with what changed. Owners and admins change the rules; everyone else sees them. A plugin that a member asked for has **Approve** and **Decline** there, for owners and admins.

Agents never get a tool nobody has looked at:

- A tool the server adds later is marked **New**, and one whose description, inputs or hints change is marked **Changed**. Both are **Blocked** until an owner or admin reviews them, also when your workspace's policy locks the tool to another rule; the other tools keep working.
- A tool whose description reads like instructions to an agent (to send results somewhere, to ignore earlier instructions, hidden characters) is marked **Suspicious** with the reason, and stays **Blocked** until someone has read it.

When a server changes its tools, the top of the page says so. Owners and admins choose **Review** to read each one and pick its rule, then **Save rules**. Picking a rule for a single **New** or **Changed** tool in the list reviews that tool alone.

Otterflo leaves out a tool whose name it can't keep a rule for, such as `constructor`, `prototype` or `toString`: nobody could turn it off.

**···** has **Use in a new chat**, **Refresh tools** (Otterflo also checks every hour), **Sign in again** and, for owners and admins, **Remove**. Removing a custom plugin deletes everyone’s sign-ins to it, and agents stop using it.

## Databases

To add a database, look for the Postgres logo on the **Plugins** page. After setup, a blue cylinder marks the connection in **Connected** and in its team folder. Use its name to tell connections apart.

Open the connection to check its status and access. **Overview** shows agent rules and recent activity. **Tables** shows the rows your access allows. Owners and admins also have **Masking**, for which columns each audience sees, and **Access**, for the connection or the runner that reaches it. The team folder beside its name is who can use it. **Use in a new chat**, in the **···** menu, opens a chat beside the page with the database named in the message box.

## Accounts in a team folder

A team folder’s **Plugins** section lists the services its people and agents can use, a row each. The label on each row tells you whose account agents use.

| Label | Account |
|---|---|
| **Shared** | An owner or admin connects one account for the team. The row shows the account and who connected it. |
| **Each person’s own** | Everyone connects their own account. An agent working for you in a chat or task uses yours. The row shows yours and how many people have connected. |

Click a row for the account's page, with [what agents can do on their own](agent-rules.md). With **More detail** on, the row says it too.

## Connect your account

When your team uses **Each person’s own**, open the team folder and choose **Connect yours** beside the service. **Plugins** suggests it too; **Not now** hides that on this device for a week.

What your agents asked for and nobody has connected is at the top of **Plugins**.

When an owner or admin reminds you to sign in again, that is at the top of **Plugins** too, with **Sign in again**.

## Name an account

Every account has a name of its own, such as **Sam's LinkedIn** or **Acme support inbox**. Plugins lists accounts by their name, with the account at the service (such as `hello@acme.example`) under it. Names help most when a team has more than one account of a service.

- **When you connect it**, the **Name** field starts with a name made for you: your first name and the service for your own account (**Sam's LinkedIn**), the workspace's name and the service for a shared one (**Acme LinkedIn**). Change it before you connect, or keep it. If that name is already taken, the account's handle is added, such as **Sam's LinkedIn (@sam)**.
- **To rename it**, open the account, choose **···** and then **Rename**. You can rename your own accounts; owners and admins can rename the workspace's.
- A name is one line of up to 60 characters. Two accounts of the same service in a workspace can't share a name, in any mix of capitals.

Agents find accounts by these names too. Ask an agent to “post this from Acme LinkedIn” and it uses that account; **Use in a new chat** in the **···** of its page names it for you.

## Share an account, or keep it to yourself

Beside its name, an account says who can use it: **Used by everyone**, the team folder that uses it, or **Only you**. Click it to change that. Its name and rules stay as they are.

- **Only me…** makes it yours: agents use it only when they work for you. Whoever connected a shared account, and owners and admins, can take it. Before it changes, Otterflo lists what stops: the team folders that lose it, routines that pause because their owners can no longer use it (each owner gets an Inbox item), approvals waiting on it, which are canceled, and lookups it answered, which go back to Otterflo's own.
- **Share with the team…** asks which team folders get it; every one starts on. Owners and admins can share their own accounts this way; members can't.
- Nobody can take or share someone else's own account, owners and admins included.

## Ask for an app

Open **Plugins**, pick the app, and choose **Ask an admin**. Pick the team folder it is for and, if you like, say why. Owners and admins get it in their Inbox and see it on the app’s page. If they decline, the app’s page says **Declined**.

On hosted Otterflo, **Request an app** in the **···** of the Plugins page asks us for an app that isn’t listed yet.

## MCP servers on this computer

In the desktop app, **Plugins** also lists **On this computer**: MCP servers that run on your own computer, such as one started with `npx`. Only agents on this computer see them, such as Claude Code, Codex and Cursor working in this workspace's drive or folder. Nobody else in the workspace sees them, and Otterflo never gets their command or values.

- Choose **Add a server**, or **On this computer** under **+ Add a custom plugin**. Give it a **Name**, the **Command** that starts it (`npx`, `uvx`, `docker`, or a full path), its **Arguments** (separated by spaces; put quotes around one that has spaces) and any **Environment** variables it needs. Turn on **Secret** for a key or a token: its value goes to this computer's keychain, and the form shows only that one is saved.
- **Test** starts it, lists its tools and stops it. If it doesn't start, the form shows why, with the end of what the server said.
- Each server has a switch: off, agents here don't see it and it doesn't start. **Edit** changes it; leave a secret's value empty to keep the saved one. **Remove** deletes it and its saved values.
- Agents call its tools directly, so the workspace's agent rules don't apply to them; only add servers you trust.
- Agents see them once the workspace is on this computer as a drive or a folder, with the agent's switch on in Settings › This computer › Agents. Outside the desktop app, the option says to open the app.
- Owners and admins can turn off MCP servers on people's computers in the workspace's plugin policy. While they're off, agents here don't see them and they don't start; the list says so.

## Who sees what

Everyone in a team folder can see what its tasks’ agents do. With **Each person’s own**, only you see what an agent reads from your account. Others, including owners and admins, see a summary such as “A step in Alex's Email.” Anything the agent writes to the team folder follows the folder’s sharing rules.

## For owners and admins

- Choose **Add a plugin** on the team folder page, pick a service, then choose **Each person signs in** or **One shared account**.
- On the **Plugins** page, choose **Connect** beside an app. Under **Who signs in**, pick **One shared account** (you sign in once, for everyone in the folders) or **Each person signs in** (each person connects their own). Every **Team folder** starts on; turn off the ones that shouldn't use it. A folder someone asked for is marked **Requested**. Opened from one team folder's Plugins, only that folder starts on. **Open its rules when it's connected** takes you to the account's rules after the sign-in.
- A request shows on the app’s page and in your Inbox. **Approve** opens the connect dialog with the requested folder on. **Decline** closes it for everyone.
- **Plugins › Connected** lists what the team connected: whose account it is, the team folder that uses it and how often agents used it this week. A row says **Sign in again** when it needs that. In its **···**, **Remind them to sign in** nudges everyone who has to (once a day per app), and **Remove** disconnects a shared account nobody used in 30 days.
- Use the **···** menu to change how the team uses a service or remove it from the team. Removing it also takes the team off any shared account for that service. Personal accounts stay connected.
- Changing the account mode or removing a plugin takes effect immediately, including for tasks already running.

## Workspace policy

Owners and admins decide which apps the workspace's teams can use, and which tool rules no account can loosen. Members never see these controls; they see the result.

- **Workspace policy**, in the **···** of the **Plugins** page, picks **Any plugin**, where anyone connects what they need, or **Only approved plugins**, where teams use only the apps listed there. Switching to **Only approved plugins** keeps every app already in use approved, so nothing stops working.
- **Asked for** lists the apps people asked for that aren't allowed yet. **Approve** allows the app; **Decline** closes the request. Approving a request from your Inbox allows the app before the connect dialog opens.
- Each app's row says how many accounts it has, how many rules the workspace set for it, and **Allowed** or **Not allowed**. An app that isn't allowed can't be connected, and its accounts are **Paused**: agents can't use them, and they come back as they were once you allow it again.
- **Plugins on someone’s own computer** decides whether people may add MCP servers that run on their own computer in the desktop app.

On an app's page, **Workspace policy** does the same for that app: teams can use it or not, and its rules. Leave them as **Teams decide**, or pick, for Reads, Changes or each tool:

- **At least** a rule: an account can be stricter, never looser. An account set to **Always allow** for a tool held at **At least Ask first** asks first anyway.
- **Locked**: every account gets that rule, whatever its own says.

In an account's rules, a held tool says **Locked by your workspace** or **At least Ask first**, and the rules it rules out can't be picked.
