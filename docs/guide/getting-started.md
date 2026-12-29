# Getting started

Otterflo runs at https://app.otterflo.com. This page covers making an account, setting up your first workspace, finding your way around, and what Home shows when you open it.

## Get an account

1. Open https://app.otterflo.com/sign-up. The page is **Create your workspace**.
2. Choose **Google** or **Microsoft**, or type your work email and choose **Email me a code**.
3. On **Check your inbox**, type the six digits from the email, then choose **Verify and continue**. A code works for 10 minutes. **Resend** sends a new one, and **Use another email** goes back to the address.

While you check your inbox, Otterflo already reads your company's public website, found from your email's domain. With a personal address (gmail.com and the like), the next page asks for your company's website.

If sign-ups are invite-only, the page says **Otterflo is invite-only for now**, with a link to the waitlist when there is one. People who already have an account can always sign in, and an invitation always gets you in.

### Joining from an invitation

The email reads "Alex Morgan invited you to Acme on Otterflo", with **Accept the invitation**. Its link opens **Join Acme**:

- **Signed out:** it says which address the invite is for, such as `s•••@acme.example`. Choose **Sign in** or **Create an account** with that address, and you come back here.
- **Signed in:** it shows your role, the teams you'll join, and the workspace's people and agents. Choose **Accept and join** or **Decline**.
- **Signed in with another address:** it says which address the invite is for. Choose **Use another account**.

An invite expires after 7 days. Accepting opens the workspace: there is no setup to go through. On your first visit Home says **Welcome to Acme**, with two things to ask for: **Show me around** goes through the folders you can open, and **Plan my week as tasks** asks you a few questions first.

### Joining with a workspace's address

A colleague can also send you their workspace's address, such as `app.otterflo.com/w/acme`. Open it and sign in. Without an account, choose **Use an email code** there: that makes one. Either way you come back to the address.

- **Ask to join** sends a request to the workspace's owners and admins. You get an email when they let you in.
- **Join** is there instead when the workspace lets everyone with your email domain in. It opens at once.

## Sign in

https://app.otterflo.com/sign-in takes these ways in:

| Way | How |
|---|---|
| Email code | **Use an email code**, under the form, then the six digits from the email |
| Password | Your email and password. **Forgot password?** emails a link to set a new one |
| Google | **Google**, where the server has it set up |
| Microsoft | **Microsoft**, where the server has it set up: a work, school or personal Microsoft account |

An account made with a code, Google or Microsoft has no password: sign in the way you signed up, or set one in Settings › Account › **Set a password**. Settings › Account › Sign-in also connects and disconnects Google and Microsoft; the last way you sign in can't be disconnected.

### When Microsoft asks for an email code

Otterflo trusts the email Microsoft sends only when Microsoft confirms the address belongs to you. When it doesn't (some work and school accounts):

- **You already have an Otterflo account with that email:** the page says so. Sign in with **Use an email code**, then connect Microsoft in Settings › Account. From then on, **Microsoft** signs you in.
- **You're new:** the page asks you to confirm the address with an email code first. Then connect Microsoft in Settings › Account.

## Set up your workspace

Once you're in, two steps set up a workspace for your company. What you type is kept: when you reload the page, or close it and come back another day, you go on where you were. If your account has no name yet, a small page asks for it first: **What should we call you?**

### Your company

**What's your company's website?** Otterflo reads the public pages of the site behind your work email, or of the address you type, and fills in the rest: your logo, your name, what you do and your colors. Rest the pointer on one of them to see where it was read.

- **Change anything in place.** The pencil beside the name opens the name, a short name and the workspace's **Address** (its links read `app.otterflo.com/w/acme`). The pencil on the logo takes another picture, a PNG, JPEG, WebP, GIF or SVG up to 1 MB, or takes it away. A click on a color changes it, makes it the main color or removes it, and the plus adds one, up to six.
- **Another website:** type its address and press ↵.
- **No website, or what it says is wrong:** choose **We don't have one** (Esc) and fill in the name yourself. **Use what we found** brings the rest back.
- **A slow website:** after ten seconds you can fill it in yourself. What it still says goes only where you left something empty.

**Continue** (⌘↵) makes the workspace.

If someone at your company already has a workspace that people on your email domain may join, it stands above with **Join**, so you don't make a second one.

### Your team folders and your people

**Which teams work at …?**, with your company's name, has two lists side by side. Everything in them is optional, and you can change it later in Settings.

- **Team Folders** are the ones a company like yours starts with. Switch them on or off, rename them with the pencil, or **Add a folder**, up to twelve. General is always there, and everyone is in it. The menu above them, such as **For a software company**, suggests folders for another kind of company.
- **Invite your team:** type a name (`avery` becomes `avery@acme.example`) or a whole address, then ↵ or a comma. You can paste a list too. The menu beside each person says which team folder they join, and whether as Member or Admin. Colleagues who are on Otterflo already are on the list with a tick: take it away to leave one out, or choose **Invite none** above them.
- **Copy an invite link** copies your workspace's address. Someone who opens it asks to join, and you say yes in your Inbox.
- **Let anyone at acme.example join** lets people with a verified email of your company in by themselves, as Member in General.

**Continue** makes the folders, sends the invitations and opens your workspace. When an invitation doesn't go out, the page says why and the rest stays done: **Try again** sends only that one, and **Go on without them** opens the workspace. **Back** (⌘[) goes to your company again.

### One more company

**New workspace** in the workspace menu opens the same two steps for another company, with a way back to the workspace you came from at the top. Each workspace has its own people, files and agents.

### What Otterflo does meanwhile

Otterflo's built-in agent reads your website and writes two files into General / Company, `company.md` and `voice.md`. Every agent reads them before it answers, and you can change them like any other file. In your chats is **What I learned about Acme**, where it says what it learned about your company and three things it could do next. The agent needs a model: when the workspace has none yet, add one in Settings › Models.

### Your first day

Your workspace opens on Home with **Welcome to Acme**, the message box and three first things to ask for. They come from what your website showed and from the team folders you chose, such as **Write a help article**, **Draw a one-page pitch** or **Plan a month of posts**.

The first one's words are in the message box when the page opens. Click another, and its words take their place, with the folder it belongs in. Nothing is sent yet: change the words as you like, then press **Enter**. If you had written something there already, **Undo** brings it back.

Under that, owners and admins have **Finish setting up**. A row that's done has a check:

| Row | What it does |
|---|---|
| **Connect the tools you use** | Opens Plugins. A logo at its right opens that tool's own page: first the tools your website showed, then the ones most companies use |
| **Invite your team** | Opens the same invitation as Settings › Members |
| **Bring in your files** | Uploads the files you pick into General, the folder everyone in the workspace can open. **Drop files here**, under General in the side panel, does the same |
| **Write our company page from acme.example** | There when your workspace had no model during setup and has one now. Otterflo reads your website and writes `company.md` and `voice.md` |
| **Choose your team folders and people** | There when you left the setup before its end. It takes you back to that step |

In a browser, the link at the end is [the desktop app](desktop-app.md) for your computer.

Once you've started a chat or brought in a file, Home is [the usual one](#home) the next time you open it. **Finish setting up** stays at its end until everything on it is done, for two weeks at most. **Hide** puts it away sooner.

## Finding your way around

The menu on the left has ten places, always in the order of the table below, with **Routines**, **History** and **Plugins** at the bottom. The one you're in has a gray background. The number on **Inbox** is how many things wait for you. An app you don't use can go: see [What is in your menu](#what-is-in-your-menu).

Click the place you're in again, or press ⌘B (Ctrl+B on Windows and Linux), to hide or show its [side panel](side-panel.md). On **Home** with a file or a chat open, that click first goes to Home's own page, with the cursor in the message box. The panel's button stands before the panel's title, and at the same spot at the start of the page's top row while the panel is hidden. ⌘-click a place (Ctrl-click on Windows and Linux) to open it in a new tab.

A chat can stand beside every place, and it stays with you as you go from one to the next: ⌘J brings it and closes it ([A chat beside your page](files-and-chats.md)).

Use the search button at the top of the side panel or press ⌘K to [search](#search) from anywhere. Click your workspace's name at the bottom left to switch workspaces, open settings or manage your account. At the top of that menu, **More detail** has the pages show more: what each agent at work is doing on Home, and the code in Code. It's your own choice, and it goes with you to every computer you sign in on.

| Place | What's there |
|---|---|
| **Home** | Your workspace's files and folders, and Home when no file is open |
| **Inbox** | What waits for you: what agents ask first, results and tasks to check, people who ask for something ([The Inbox](inbox.md)) |
| **Chats** | Your chats with agents and people |
| **Tasks** | Teams' boards, projects and tasks (it was called Work) |
| **Designs** | Everything that was drawn, as pictures, and your brand kits |
| **Code** | Changes to your repositories, each on [a page of its own](code.md) |
| **Apps** | Tasks, Designs and Code with what's in them now, and which of them are in this menu |
| **Routines** | Agents' work on a schedule or an event ([Routines](routines.md)) |
| **History** | [What people and agents changed](history.md), with an Undo for each change |
| **Plugins** | Connected tools and accounts |

Home's side panel has **+ New** at the top, then your latest Chats, Favorites, Team Folders and Private files, in the order you choose. Designs, Tasks, Routines, Chats, Inbox and Plugins have the same kind of side panel, with each team folder and its projects ([The side panel](side-panel.md)).

### What is in your menu

**Apps** has a card for Tasks, Designs and Code, with a small picture of what's in each now: the tasks due this week (all that are open, in a week with nothing due), the newest designs, the newest open changes in your repositories. It shows and counts only what you can open. Click the picture, or **Open**, to go there.

Turn **In your menu** off for an app you don't use, and it leaves the menu on the left. Turn it on again to bring it back. Tasks, Designs and Code can go. The other places always stay.

- **It's your menu alone.** Nobody else's changes, and yours is the same on every computer you sign in on. Each workspace has its own.
- **The app still works.** Links to it, ⌘K and its row in the side panel of **Apps** open it as before. While it's open, **Apps** is the place with the gray background.

### Light or dark, and More detail

**Settings › Look** has both, by picture:

- **Light**, **Dark** or **Same as my computer**, which goes dark when your computer does. The choice is for the computer you're on.
- **More detail**, with what it adds to Home and to Code. It's the switch from your workspace's menu, so changing it in one place changes it in both.

### Search

⌘K opens search over whatever you're doing (⌘⇧F too, with the preview on). Type a few letters of a name and press ↵ to open it: files, tasks, chats, databases, places and the pages of Settings, then what matched inside files, tasks and chats, with the words that matched. With nothing typed it shows your recent searches.

Each result says where it stands: a tag such as **Waiting for you**, its team folder, and when it last changed. Moving dots in place of the time mean an agent is working on it. When two results read the same, each shows the whole way to it, and so does a result's tooltip.

- **Narrow it** with the choices under the field: **Files**, **Chats** or **Tasks**, and at the right one team folder (chats aren't in a team folder). **Show all files** at the end of a group does the same.
- **Ask a question** and Otterflo answers at the top, from what you can open, with a small number wherever it cites a source and the sources it cited under the answer. A question asks on its own; for anything else, press ⇧↵ or pick **Ask Otterflo about** at the top. Esc stops an answer that's still coming. **Open as chat** keeps it as a chat of yours, and **Ask a follow-up** continues it in place.
- **Preview:** in a wide window the highlighted result shows on the right, with the passage that matched marked; the button at the bottom right shows and hides it. With an answer showing, a source's number or chip previews that source.
- A result opens where you are when that place can show it (a file in Home stays in Home), and a file opened that way stays open. A chat opens beside the page you're on.
- **No connection?** Names of files, tasks and chats are still found. Search says when it couldn't look inside them, with **Try again**.

An old link to the Search page (`/search?q=…`) opens search over Home, with its words and filters filled in.

Otterflo's own agent shows as the otter's face, and other agents as their own logo or a plain face. Their names stay in the normal text color. Moving dots, navy in light mode and apricot in dark, mean an agent is working right now.

### An agent's changes in your files

What an agent changes lands right away. Nothing waits for you to accept it, and you can take any of it back.

- **In a page, a sheet or a text file,** a thin line stands beside what changed last. Point at it to see who changed it and when.
- **The time at the top of the file** opens its history: every change, with what went and what came, and **Undo just this** for each.
- **[History](history.md)**, in the menu on the left, has everything people and agents changed, in one list.

### An agent's changes in a design

What an agent changes in a design lands right away, and you see it happen. An artboard it made says **New** beside its name until you've looked. The time at the top of the design opens its history, with **Undo just this** for each change ([Designs](designs.md#an-open-design)).

### Captions on images

A picture in a document shows its Markdown title as a caption under it: write `![A short description](photo.png "The caption")` in Markdown. The description in brackets is read aloud by screen readers and isn't shown.

## Home

**Home keeps what you open:** tasks from Tasks and designs from Designs stay open in Home too, so you can come back to Home and carry on ([A chat beside your page](files-and-chats.md#home-keeps-what-you-open)). Your workspace opens to **Home** whenever no file is open. **+ New** at the top of the side panel, then **Chat**, brings you back to it with the message box ready to type in. [Home and Team Folders](home-and-teamspaces.md) has the details.

- **The message box:** say what you want done and press Enter. Otterflo starts a chat about it right there in Home, and it's listed in Chats too. The folder in the box says where it works: **All folders** by default, or one of your team folders or projects.
- **Jump back in:** the four files you most likely want next, each a small picture with its name. Point at one to see where it is and why it's there.
- **Changed since Friday** (or whenever you were here last): what people and agents changed, in files and repositories, with who did it, the lines or what happened, the team folder and the time. A row opens what changed, and **History** has what came before.
- **Working now**, with **More detail** on: the agents at work, and what each one does right now.

On your first day, and in a workspace with nothing in it yet, Home welcomes you instead, with a few first things to ask for ([Your first day](#your-first-day)).

## Next

- [Home and Team Folders](home-and-teamspaces.md): the message box, what changed since your last visit, and each team folder's page with its plugins and projects.
- [Connect Claude Code](connect-claude-code.md): Claude Code and other agents in your workspace, as you.
- [The desktop app](desktop-app.md): your workspaces on your computer.
- [The runner](runner.md): a database on a private network.
