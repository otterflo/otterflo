# Getting started

Otterflo runs at https://app.otterflo.com. This page covers making an account, setting up your first workspace, finding your way around, and what Home shows when you open it.

## Get an account

1. Open https://app.otterflo.com/sign-up. The page is **Create your workspace**.
2. Choose **Continue with Google** or **Continue with Microsoft**, or type your work email and choose **Email me a code**.
3. Type the six digits from the email under **Code from your inbox**, then choose **Verify and continue**. A code works for 10 minutes. **Resend** sends a new one.

While you check your inbox, Otterflo reads your company's public website, found from your email's domain. With a personal address (gmail.com and the like), it asks for your company's website instead, or you go on with **No website**.

If sign-ups are invite-only, the page says **Otterflo is invite-only for now**, with a link to the waitlist when there is one. People who already have an account can always sign in, and an invitation always gets you in.

### Joining from an invitation

The email reads "Alex Morgan invited you to Acme on Otterflo", with **Accept the invitation**. Its link opens **Join Acme**:

- **Signed out:** it says which address the invite is for, such as `s•••@acme.example`. Choose **Sign in** or **Create an account** with that address, and you come back here.
- **Signed in:** it shows your role, the teams you'll join, and the workspace's people and agents. Choose **Accept and join** or **Decline**.
- **Signed in with another address:** it says which address the invite is for. Choose **Use another account**.

An invite expires after 7 days. Accepting opens the workspace: there is no setup to go through.

## Sign in

https://app.otterflo.com/sign-in takes these ways in:

| Way | How |
|---|---|
| Email code | **Use an email code**, under the form, then the six digits from the email |
| Password | Your email and password. **Forgot password?** emails a link to set a new one |
| Google | **Continue with Google**, where the server has it set up |
| Microsoft | **Continue with Microsoft**, where the server has it set up: a work, school or personal Microsoft account |

An account made with a code, Google or Microsoft has no password: sign in the way you signed up, or set one in Settings › Account › **Set a password**. Settings › Account › Sign-in also connects and disconnects Google and Microsoft; the last way you sign in can't be disconnected.

### When Microsoft asks for an email code

Otterflo trusts the email Microsoft sends only when Microsoft confirms the address belongs to you. When it doesn't (some work and school accounts):

- **You already have an Otterflo account with that email:** the page says so. Sign in with **Use an email code**, then connect Microsoft in Settings › Account. From then on, **Continue with Microsoft** signs you in.
- **You're new:** the page asks you to confirm the address with an email code first. Then connect Microsoft in Settings › Account.

## Set up your workspace

Once you're in, Otterflo sets up a workspace for your company. The steps across the top are Sign up, Company, Teams, People and Tools. Teams, People and Tools can be skipped, and a reload carries on where you were.

| Step | What you see | What you do |
|---|---|---|
| Your name | **What should we call you?**, when the account has no name yet | Type the name teammates see |
| Company | **We set up Acme**: the name, logo, brand colors, business type and what you do, each with where on the site it was read | Edit or remove any card, check the workspace's **Address** (its links read `app.otterflo.com/w/acme`), then **Confirm _n_ findings**. **Start blank** gives a plain form instead, and **Use another website** reads another site |
| Company knowledge | General / Company, with `company.md` open: files every agent reads before it answers | **Looks right** |
| Teams | **Teams for a software company**, or your own business type | Toggle, rename or add teams. Each gets its own folder |
| People | **Bring your team** | Invite people by email as Member or Admin, pick colleagues already on Otterflo, or let anyone with a verified @acme.example email join |
| Tools | The tools spotted on your site, or **Bring your data** | Connect a Postgres database (read-only, personal columns start masked), or drop files into General / Uploads. Then **Finish** |

Then the workspace opens on a chat, **What I learned about Acme**, where Otterflo's built-in agent says what it learned about your company and three things it could do next. The agent needs a model: when the workspace has none yet, the setup says so, and you add one in Settings › Models.

If someone at your company already has a workspace that people on your email domain may join, the setup shows it with **Join**, so you don't make a second one.

## Finding your way around

The bar on the left has seven places, in this order. The one you're in is tinted blue. Click it again or press ⌘B to hide or show its [side panel](side-panel.md). In the Mac app the panel button sits beside the panel title while open and below the window controls while hidden. Elsewhere it stays at the top of the bar.

Use the search button at the top of the side panel or press ⌘K to [search](#search) from anywhere. Click your workspace's name at the bottom left to switch workspaces, open settings or manage your account.

| Place | What's there |
|---|---|
| **Home** | Your workspace's files and folders, and Home when no file is open |
| **Inbox** | What needs you: approvals, reviews, mentions |
| **Chats** | Your chats with agents and people |
| **Tasks** | Teams' boards, projects and tasks (it was called Work) |
| **Designs** | Your designs, by team folder and project |
| **Routines** | Agents' work on a schedule or an event |
| **Plugins** | Connected tools and accounts |

Home's side panel has **+ New** and **Guide** at the top, then your Favorites, Team Folders, Private files and latest Chats, in the order you choose. Design, Tasks, Routines, Chats, Inbox and Plugins have the same kind of side panel, with each team folder and its projects ([The side panel](side-panel.md)).

### Search

⌘K opens search over whatever you're doing (⌘⇧F too, with the preview on). Type a few letters of a name and press ↵ to open it: files, tasks, chats, databases and places, then what matched inside files, tasks and chats, with the words that matched. With nothing typed it shows your recent searches.

- **Narrow it** with the chips under the field: **Files**, **Chats** or **Tasks**, and one team folder (chats aren't in a team folder). **Show all files** at the end of a group does the same.
- **Ask a question** and Otterflo answers at the top, from what you can open, with a small number wherever it cites a source and the sources it cited under the answer. A question asks on its own; for anything else, press ⇧↵ or pick **Ask:** at the top. Esc stops an answer that's still coming. **Open as chat** keeps it as a chat of yours, and **Ask a follow-up** continues it in place.
- **Preview:** in a wide window the highlighted result shows on the right, with the passage that matched marked; the button at the right of the chips shows and hides it. With an answer showing, a source's number or chip previews that source.
- A result opens where you are when that place can show it (a file in Home stays in Home), and it opens as a tab that stays, not as a preview tab.

An old link to the Search page (`/search?q=…`) opens search over Home, with its words and filters filled in.

Agents are blue in Otterflo: Otterflo's own agent shows as the otter's face, and its name stays in the normal text color. The blue moving dots mean an agent is working right now.

### An agent's changes in a document

When an agent changes a document for you, each passage it changed has a light blue background and the agent's face in the margin, until you decide. Under the first one are **Keep** and **Rewind**, with the agent's name and when it made the change. With more than one passage, "1 of 3" and its arrows take you to the next one. Both buttons act on all of the agent's changes to the document: ⌘↵ keeps, and ⌘⌫ rewinds when the caret isn't in the text. Rewind brings back the document as it was before the agent's changes. When the same agent changed other files too, **Keep all** keeps every one of them. If the agent changed only the document's properties, the buttons are at the top.

Anyone else who opens the document sees the same blue passages with "Suggested by Otterflo" under each, and no buttons: keeping or rewinding is up to the person the agent worked for.

### An agent's changes in a sheet

When an agent changes a CSV or TSV file for you, the values it changed show in blue with a dotted underline, and the header of each column it changed carries the agent's face. The footer under the table counts them ("3 changes"): click the count, or the arrows beside it, to go from one changed cell to the next. **Rewind** and **Keep** sit at the right of the footer, with the same keys: ⌘↵ keeps, ⌘⌫ rewinds. Anyone else who opens the sheet that day sees the blue values and the count, without the two buttons: those are yours.

### An agent's changes in a design

When an agent changes a design for you, a bar at the bottom of the canvas says what it did, such as "Otterflo updated the headline" or "Otterflo updated 3 layers", with **Rewind** and **Keep** (⌘⌫ and ⌘↵). When it changed more than one artboard, the arrows step through them. An artboard it made says **New** beside its name, and the Artboards panel marks the ones it changed. Anyone else who opens the design that day sees those marks, without the bar.

### Captions on images

A picture in a document shows its Markdown title as a caption under it: write `![A short description](photo.png "The caption")` in Markdown. The description in brackets is read aloud by screen readers and isn't shown.

## Home

**Home keeps what you open:** chats from the Chats page, tasks from Tasks and designs from Design open as tabs in Home too, so you can come back to Home and carry on ([A file and a chat side by side](files-and-chats.md)). Your workspace opens to **Home** whenever no file is open. **+ New** at the top of the side panel brings you back to it with the ask box ready to type in. [Home and Team Folders](home-and-teamspaces.md) has the details.

- **The ask box:** say what you want done and press Enter. Otterflo starts a chat about it right there in Home, and it's listed in Chats too. The chip under the box says where it works: **All of Acme** by default, or one of your team folders. Three suggestions below it come from your recent work; picking one puts it in the box for you to send or change. **Or start a** makes a new Doc, Design, Task or Folder in your Private folder, or uploads files there.
- **Waiting on you:** what needs you from the Inbox, with its buttons: **Approve** or **Look first** on something an agent asks, **Review** on an agent's changes, **Add** or **Not now** on a suggested change to the Guide.
- **Your Team Folders:** each team folder you're in, with its current project and how it stands, such as "4 updates today" or "Waiting on your OK". A card opens the team folder's page.
- **Jump back in:** the documents you most likely want next, by their title, each with a preview and why it's there: "Doc · You edited 2h ago", "Design · Sam Taylor commented", "Claude Code changed it while you were away", "Shared with you". Hidden files and folders, whose names start with a dot, never show.
- **Since you were here:** what changed since your last visit, by people and by agents, in plain sentences: "Otterflo changed 6 files in Holiday drop · You kept". **Everyone**, **People** and **Agents** filter it. **Review** on a run of yours opens its changes to keep or rewind.

A workspace with no files yet shows **Welcome to Acme** and three ways in:

| Card | Button | What it does |
|---|---|---|
| Drop files anywhere in General | **Upload files** | Uploads into General, the folder everyone in the workspace can open |
| Mount a database, repo or drive | **Connect a tool** | Opens Plugins |
| Claude Code works in these files | **Connect Claude Code** | Opens Settings › API keys and agents ([Connect Claude Code](connect-claude-code.md)) |

Under them, in a browser, a fourth: your workspace on your computer (**Your workspace as a drive in Finder** on a Mac), with **Get the desktop app**, which downloads the app for your Mac, Windows or Linux computer ([The desktop app](desktop-app.md)).

## Next

- [Home and Team Folders](home-and-teamspaces.md): the ask box, what's waiting on you, and each team folder's page with its plugins and projects.
- [Connect Claude Code](connect-claude-code.md): Claude Code and other agents in your workspace, as you.
- [The desktop app](desktop-app.md): your workspaces on your computer.
- [The runner](runner.md): a database on a private network.
