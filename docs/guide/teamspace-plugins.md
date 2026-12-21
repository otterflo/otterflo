# Plugins in a team folder

Open **Plugins** to see every app you can add and the ones your team connected. **All** lists the built-in lookups, what is popular in your workspace and every app by category; **Connected** lists what your team connected. Search by app name. Each app the catalog lists is marked **Verified**: Otterflo adds and checks it. An app your workspace added itself is marked **Custom**.

Open an app to see what agents can do with it and to connect it. If you see **Ask an admin**, an owner or admin needs to help. **+ Add a custom plugin**, at the top of the side panel and the page, lists what you may connect. The **Agent rules** link opens the workspace settings.

## What agents may do with an account

Each connected account has its own rules, one for each kind of thing it can do (reading, sending, deleting and so on), and you can set any single tool apart from its kind. An owner or admin, or you for your own account, can change them on the app's page, under **What agents can do**. Each tool has four icons, one per rule, and one click picks one; the same four at the top of **Reads** or **Changes** set the whole section at once. Every tool is listed.

An app's page is also where its connected accounts live. With more than one, a tab for each sits above the account: its name and details, who can use it (**Shared with the team** or **Only me**), **Use in a chat**, **···** (rename, reconnect, disconnect), its rules, what agents did with it lately, and who can use it. Opening an account anywhere else, such as a team folder or the **Connected** tab, brings you here with that account picked.

| Rule | What happens |
|---|---|
| **Runs** | Agents use it without asking. |
| **Needs approval** | Agents ask before each use, except in Auto mode. |
| **Asks first** | Agents ask before each use, even in Auto mode. |
| **Off** | Agents can't use it. |

Changing budgets and spend never runs on its own: it asks first or is off. Without an account connected, the app's page shows the rules a new account starts with.

The side panel lists each team folder with its plugins' icons; click one to open the team folder's plugins. **Shared with everyone**, under Workspace, is what is connected for the whole workspace.

## Databases

To add a database, look for the Postgres logo on the **Plugins** page. After setup, the blue database with a plug marks the connection in **Connected** and in its team folder. Use its name to tell connections apart.

Open the connection to check its status and access. **Overview** shows agent rules and recent activity. **Tables** shows the rows your access allows. **Use in a chat** starts a chat with the database named in the message box.

## Accounts in a team folder

A team folder’s **Plugins** section lists the services its people and agents can use. The label next to each service tells you which account agents use.

| Label | Account |
|---|---|
| **Shared** | An owner or admin connects one account for the team. The entry shows who connected it and which folders it covers. |
| **Each person** | Everyone connects their own account. An agent working for you in a chat or task uses yours. The entry shows your connection status and how many people have connected. |

The last line of each entry shows [what agents can do on their own](agent-rules.md).

## Connect your account

When your team uses **Each person**, open the team folder or **Plugins** and choose **Connect** next to the service. **Not now** hides the reminder on this device for a week.

If an agent asks for a service you haven’t connected, look under **Agents asked for** in **Plugins**.

When an owner or admin reminds you to sign in again, the reminder appears in **Plugins** with **Sign in again**.

## Name an account

Every account has a name of its own, such as **Sam's LinkedIn** or **Acme support inbox**. Plugins lists accounts by their name, with the account at the service (such as `hello@acme.example`) under it. Names help most when a team has more than one account of a service.

- **When you connect it**, the **Name** field starts with a name made for you: your first name and the service for your own account (**Sam's LinkedIn**), the workspace's name and the service for a shared one (**Acme LinkedIn**). Change it before you connect, or keep it. If that name is already taken, the account's handle is added, such as **Sam's LinkedIn (@sam)**.
- **To rename it**, open the account (on its app's page), choose **···** and then **Rename**. You can rename your own accounts; owners and admins can rename the workspace's.
- A name is one line of up to 60 characters. Two accounts of the same service in a workspace can't share a name, in any mix of capitals.

Agents find accounts by these names too. Ask an agent to “post this from Acme LinkedIn” and it uses that account; **Use in a chat** beside an account on its app's page names it for you.

## Share an account, or keep it to yourself

Beside **Use in a chat**, an account says who can use it: **Shared with the team** or **Only me**. Pick the other one to move it. Its name and rules stay as they are.

- **Only me** makes it yours: agents use it only when they work for you. Whoever connected a shared account, and owners and admins, can take it. Before it changes, Otterflo lists what stops: the team folders that lose it, routines that pause because their owners can no longer use it (each owner gets an Inbox item), approvals waiting on it, which are canceled, and lookups it answered, which go back to Otterflo's own.
- **Shared with the team** asks which team folders get it, **General** first. Owners and admins can share their own accounts this way; members can't.
- Nobody can take or share someone else's own account, owners and admins included.

## Ask for an app

Open **Plugins**, pick the app, and choose **Ask an admin**. Pick the team folder it is for and, if you like, say why. Owners and admins get it in their Inbox and see it on the app’s page. If they decline, the app’s page says **Declined**.

On hosted Otterflo, **Request an app** at the bottom of the Plugins page's categories asks us for an app that isn’t listed yet.

## Who sees what

Everyone in a team folder can see what its tasks’ agents do. With **Each person**, only you see what an agent reads from your account. Others, including owners and admins, see a summary such as “A step in Alex's Email.” Anything the agent writes to the team folder follows the folder’s sharing rules.

## For owners and admins

- Choose **Add a plugin** on the team folder page, pick a service, then choose **Each person connects their own** or **One shared account**.
- On the **Plugins** page, open an app and choose **Connect**. Under **Who signs in**, pick **One shared account** (you sign in once, for everyone in the folders) or **Each person signs in** (each person connects their own). Turn on the **Team folders** that may use it; a folder someone asked for starts on, marked **Requested**. **Agent rules** shows what agents may do by default; **Change** opens the account’s rules once it is connected.
- A request shows on the app’s page and in your Inbox. **Approve** opens the connect dialog with the requested folder on. **Decline** closes it for everyone.
- **Plugins › Connected** lists what the team connected: who signs in, the team folders, this week’s calls and the status. **Remind** nudges everyone who needs to sign in again (once a day per app). **Remove** disconnects a shared account nobody used in 30 days.
- Use the **···** menu to change how the team uses a service or remove it from the team. Removing it also takes the team off any shared account for that service. Personal accounts stay connected.
- Changing the account mode or removing a plugin takes effect immediately, including for tasks already running.

## Workspace policy

Owners and admins decide which apps the workspace's teams can use, and which tool rules no account can loosen. Members never see these controls; they see the result.

- **Plugins › Workspace policy** (or **All plugin policies ›** on any app's page) picks **Any plugin**, where anyone connects what they need, or **Only approved plugins**, where teams use only the apps listed there. Switching to **Only approved plugins** keeps every app already in use approved, so nothing stops working.
- **Asked for** lists the apps people asked for that aren't allowed yet. **Approve** allows the app; **Decline** closes the request. Approving a request from your Inbox allows the app before the connect dialog opens.
- Each app's row says how many accounts it has and which teams use it, its tool rules, and **Allowed** or **Not allowed**. An app that isn't allowed can't be connected, and its accounts are **Paused**: agents can't use them, and they come back as they were once you allow it again.
- **Allow local MCP servers** decides whether people may add MCP servers that run on their own computer in the desktop app.

On an app's page, the **Workspace policy** panel at the top does the same for that app: **Teams can use** it or not, and its **Tool rules**. Leave them as **Teams decide**, or choose **Set some** and pick, for Reads, Changes or each tool:

- **At least** a rule: an account can be stricter, never looser. An account set to **Runs** for a tool held **At least Asks first** asks first anyway.
- **Locked**: every account gets that rule, whatever its own says.

In an account's rules, a held tool says **Locked · your workspace** or **At least Asks first · your workspace**, and the rules it rules out are dimmed.
