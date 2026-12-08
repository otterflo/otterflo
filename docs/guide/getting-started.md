# Getting started

Otterflo runs at https://app.otterflo.com. This page covers making an account, setting up your first workspace, and what Files shows when you open it.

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

## Files Home

Files opens to **Home** whenever no file is open. Home is also the first row of the Files sidebar, and **New chat** is in its header.

- **Jump back in:** the files you most likely want next, each with a preview and why it's there: "You edited 2h ago", "Sam Taylor commented", "Claude Code changed it while you were away", "Shared with you".
- **Since you were here:** what changed since your last visit, by people and by agents. **Everyone**, **People** and **Agents** filter it. An agent's changes are one row per run, and **Review** on a run of yours opens its changes to keep or rewind.

A workspace with no files yet shows **Welcome to Acme** and three ways in:

| Card | Button | What it does |
|---|---|---|
| Drop files anywhere in General | **Upload files** | Uploads into General, the folder everyone in the workspace can open |
| Mount a database, repo or drive | **Connect a tool** | Opens Plugins |
| Claude Code works in these files | **Connect Claude Code** | Opens Settings › API keys and agents ([Connect Claude Code](connect-claude-code.md)) |

Under them, in a browser, a fourth: **Your workspace as a drive in Finder**, with **Get the Mac app**, which downloads the app for Macs with Apple silicon ([The Mac app and drive](mac-app.md)).

## Next

- [Connect Claude Code](connect-claude-code.md): Claude Code and other agents in your workspace, as you.
- [The Mac app and drive](mac-app.md): your workspaces in Finder.
- [The runner](runner.md): a database on a private network.
