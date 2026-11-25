# Privacy Policy

Last updated November 25, 2026

This policy explains what Program Alpha, Inc. collects when you use Otterflo, how we use it, and the choices you have. We use your information to run the service, we never sell it or use your content to train AI models, and content you ask an agent to work on is sent to the AI model provider that runs that request.

## Who we are and what this policy covers

Otterflo is a shared workspace for teams and their AI agents: files, tasks and projects ("Work"), chats with agents, routines, designs, data sources and runners. It is operated by Program Alpha, Inc., a Delaware corporation ("Program Alpha", "we", "us").

This policy covers:

- the website at otterflo.com;
- the web app at app.otterflo.com;
- the Otterflo API and MCP server;
- the runner software you install on your own machines; and
- the desktop and mobile apps, when they are available.

Otterflo is in early access and is meant for work use by businesses and professionals.

**Your workspace's content.** A workspace belongs to the customer that runs it, usually a company or team. We process the content in a workspace on that customer's behalf, to provide the service they asked for. Under data protection law that makes us their processor or service provider for that content, and the customer decides how it is used. If your workspace belongs to your employer or another organization, it controls that content, and we may pass requests about it to them.

**Everything else.** For your account, sign-in, usage and log information, and for visitors to otterflo.com, Program Alpha decides how the information is used and is responsible for it as described here.

## What we collect

### Account information

When you create an account we collect your name, your email address and whether you have confirmed it, and a profile picture if you add one or sign in with Google. You can sign in with an email address and password, with a one-time code we email to you, or with Google. If you set a password, we store only a salted hash of it, never the password itself. We also keep your settings, such as whether colleagues on your email domain may see you as a suggested teammate.

We also keep which workspaces you belong to, your role in each (owner, admin or member), and your teams.

### Information other people give us about you

Someone in a workspace can invite you by entering your email address, add you to a team, share a chat with you, or mention you in a comment. When you ask to join a workspace, its owners and admins see your name, email address, picture and whether your address is confirmed.

### Customer content

Customer content is everything you and your workspace put into Otterflo or create in it, including:

- files and folders, and every version of each file;
- tasks and projects;
- chats, including messages from people and agents, the steps agents take, and the files they change;
- comments on files and designs;
- designs, with their artboards and assets;
- routines: their instructions, schedules and triggers, and what arrives at a routine's webhook;
- results from your data sources that an agent's query returns in a chat; and
- your workspace's name, address, logo and colors.

### Connections and credentials

- **Model provider keys** that a workspace adds for providers such as Anthropic, OpenAI, Google, Mistral or an OpenAI-compatible endpoint. We store them encrypted.
- **Data source connections**: a database's host, port, database name, user name and password, the tables and columns we read from it, and your workspace's masking rules. We store the password encrypted. When a remote runner serves a data source, its connection details stay on that runner and we don't receive them.
- **Remote runners**: each runner's name, version, status and when it was last seen, and what it reports it can run (the agents installed on it and the model providers it has keys for, never the keys).
- **API keys** that people create to connect MCP clients and scripts. We store only a hash of each key, plus its name, its first few characters, when it was last used and which agent last used it.
- **Routine webhook secrets**, stored encrypted.

### Information from Google sign-in

If you sign in with Google or connect Google to your account, Google shares your basic profile and email address with us. The section "Google user data" below explains exactly what we receive and how we use it.

### Company lookup

When you sign up with a work email address, Otterflo reads your company's public website to help set up your workspace. If you sign up with a personal address (such as Gmail or Outlook), we ask for your company's website instead and read only that.

- We read a few public pages: the home page, an About page it links to, its web manifest and a few logo images. We look for the company's name, logo, colors, a one-line description, the type of business, and the tools the site uses (such as a support widget or payments provider). We don't look up people.
- The lookup can start as soon as you type your email address, before you confirm it. We show what we found only to the person who confirms that address.
- We keep the email address, the IP address the request came from, the website and what we found. We use the address and IP address to limit how many lookups can be made, so the lookup can't be misused.
- If you confirm what we found, it becomes part of your new workspace: we write it into a "Company" folder that anyone in the workspace can edit.

### Usage and log information

- **Sessions.** For each session we keep the IP address and the browser or app (its user agent), so you stay signed in and can see your devices under Settings > Account.
- **Activity.** When you were last active in each workspace, which members of that workspace can see.
- **Agent runs.** Which agent ran, for whom, on which model, its status, how many tokens it used and what it cost. Budgets and usage reports are built from this.
- **Server logs.** Our servers record requests (such as the time, IP address and what was requested) to keep the service running and secure.

### Cookies and similar technologies

See "Cookies" below.

## How we use information

We use the information above to:

- create your account, sign you in and keep your account secure;
- provide Otterflo: store and sync your files, run the agents and routines you or your workspace start, run data source queries, and show people the content they have access to;
- set up a new workspace from your company's public website, when you choose to;
- send the emails the service needs: sign-in codes, email confirmation, password resets, workspace invitations, requests to join a workspace, and replies to those requests;
- show each workspace its usage and enforce the budgets and limits it sets;
- prevent abuse, fraud and security incidents, and enforce our Terms of Service;
- fix problems and improve Otterflo; and
- comply with the law.

We don't send marketing email today. If we start, we will only send it where the law allows, and every message will let you unsubscribe.

### Legal bases (EEA and UK)

If you are in the European Economic Area or the United Kingdom, we rely on these legal bases:

- **Performing our contract with you**: providing your account, sign-in, the service and the emails it needs.
- **Legitimate interests**: keeping Otterflo secure, preventing abuse, limiting company lookups, keeping server logs, suggesting colleagues on the same email domain (which you can turn off), sending invitations a colleague asked us to send, and improving the service. We balance these interests against your rights.
- **Consent**, where we ask for it. You can withdraw consent at any time.
- **Legal obligations**, where the law requires us to keep or disclose information.

## AI processing

Agents do their work by calling AI models. When you, a teammate or a routine asks an agent to do something, the content the agent needs for that request is sent to the model provider that runs it. That can include the instruction, the conversation so far, the files the agent reads, and data source results it receives.

- **Included models.** Otterflo includes some models, which we provide with our own provider account, within a monthly allowance. For these, the model provider processes content on our behalf as one of our service providers.
- **Your own keys.** When your workspace adds its own key for a model provider, requests on that key go to that provider under your agreement with them, and their terms and privacy policy apply.
- **Remote runners.** Runs on a runner you installed call models with the keys or local models set up on that machine, so those calls go from your machine to the provider you chose.
- **Coding agents and your own subscriptions.** Otterflo can start coding agents such as Claude Code or OpenCode on a task. Where an agent uses your own sign-in or subscription with its maker, that maker's terms apply to those calls.
- **Agents you connect over MCP.** You can connect outside agents and AI assistants (for example Claude Code, Codex, ChatGPT or Cursor) to Otterflo's MCP server with an API key. They work with your access, and what they read goes to that agent and its provider under your agreement with them.
- **Data sources.** By default an agent must ask before it queries a data source, because the rows it gets back are sent to its model provider. Masking rules apply before any result leaves the runner.

**No training on your content.** We don't use customer content to train or fine-tune AI models, ours or anyone else's. For included models, we use providers whose terms don't allow them to train on content sent through their API.

AI output can be wrong. Our Terms of Service explain your responsibilities when you rely on it.

## Google user data

This section explains what Otterflo receives when you sign in with Google, or connect Google under Settings > Account.

> Otterflo's use and transfer of information received from Google APIs to any other app will adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

### What we receive

Otterflo asks Google only for the standard sign-in permissions: `openid`, `email` and `profile`. With them Google shares:

- your name;
- your email address, and whether Google has verified it;
- your profile picture (a link to it); and
- your Google account ID.

Google also returns sign-in tokens, which we keep with your sign-in record. We don't use them to reach any other Google data. Otterflo does not ask for, and cannot see, your Gmail, Google Drive, Calendar, Contacts or any other Google data.

### How we use it

Only to create your account, sign you in, keep your account secure, show your name and picture to the people you work with in Otterflo, and email you about your account and your workspaces. A Google address that Google has verified counts as confirmed, so you don't need a separate confirmation email.

### What we never do with it

- Sell it, or give it to data brokers or information resellers.
- Use it for advertising, including personalized or retargeted advertising.
- Use it to train AI models.
- Use it to determine credit-worthiness or for lending.
- Transfer it to anyone, except as needed to provide Otterflo (such as our hosting provider), to comply with the law, to protect against abuse or security threats, or as part of a merger or acquisition.
- Let people at Program Alpha read it, unless you ask us to (for example, for support), it's needed for security, or the law requires it.

### How to disconnect it

- In Otterflo, go to Settings > Account and choose **Disconnect** next to Google. This deletes the Google sign-in record and its tokens. If Google is your only way to sign in, set a password first. Disconnecting needs a recent sign-in.
- At Google, remove Otterflo on your Google Account's [Third-party apps and services](https://myaccount.google.com/connections) page.

Your name and picture stay on your Otterflo account until you change them. To delete your account entirely, see "Deleting your account or workspace" below.

## Who can see your information in a workspace

Otterflo is built for sharing, so people in your workspace see some of your information:

- **Your profile.** Members see each other's name, email address, picture and role, and when each person was last active.
- **Files.** Everyone in the workspace can open the General folder. Each team's folder is open to that team's members. Owners and admins can open every folder.
- **History.** A file's versions show who made each change, and when an agent made it, which person it worked for.
- **Tasks and projects** are visible to everyone who can open their team's folder.
- **Chats** are private to the person who starts them until that person shares them. Owners and admins can see that an agent run happened in a chat (the agent, its status and its cost), but not what was said.
- **Owners and admins** can also see the workspace's usage and spend by person, and the names of everyone's API keys (never the keys).
- **Data sources.** Each person, and each agent working for them, sees only the columns their audience is allowed to see. Masked values stay masked.
- **Colleagues on your email domain.** If your address is confirmed, then when someone with a confirmed address on the same work email domain sets up a workspace or invites people to one, Otterflo may suggest you as a colleague to invite, showing your name, email address and picture. Turn this off with "Suggest me to colleagues on my domain" under Settings > Account.
- **Domain join.** A workspace owner or admin can let anyone with a confirmed address on the workspace's email domain find the workspace and join it.

## How we share information

We do not sell personal information. We share it only as follows.

- **Service providers** that help us run Otterflo, under contracts that limit what they can do with it. By category: cloud hosting and storage (including the computers that run agents' sandboxes), email delivery, AI model providers for included models, and, once paid plans exist, payment processing. A current list is available on request at privacy@otterflo.com.
- **Services you choose.** When you or your workspace connect a model provider key, an outside agent, an MCP client or a database, we send content to it at your direction. Its own terms apply.
- **Your workspace**, as described in the section above.
- **Legal requests.** When we believe in good faith that the law, a court order or valid legal process requires it, or to protect the rights, property or safety of our users, the public or Program Alpha.
- **Business transfers.** If Program Alpha is involved in a merger, acquisition, financing or sale of assets, information may be transferred as part of that deal. This policy will continue to apply to it, and we will tell you before it becomes subject to a different policy.
- **With your consent**, in any other case.

We don't share personal information for cross-context behavioral advertising, as California law uses that term.

## Cookies

Otterflo uses only the cookies it needs to work:

- a session cookie that keeps you signed in;
- short-lived cookies that make sure a sign-in, such as with Google, finishes in the same browser that started it; and
- a cookie that remembers whether the app's sidebar is open.

The web app also uses your browser's local storage for preferences such as your theme and layout, and session storage for messages you have written but not sent yet. These stay on your device.

Neither otterflo.com nor the app uses advertising or tracking cookies, and the app runs no analytics or error-tracking tools. Because these cookies are needed for the service to work, we don't ask for consent to them. If we add any other kind, we will update this policy first and ask for your consent where the law requires.

## How long we keep information

We keep information for as long as we need it to provide Otterflo, unless the law requires us to keep it longer or we need it to resolve a dispute or investigate abuse.

- **Your account** is kept until you delete it.
- **Workspace content** (files, tasks, chats, comments, designs, routines and run records) is kept for as long as the workspace exists.
- **File versions.** Every change saves a new version, and earlier versions are kept so people can see a file's history and rewind it. When someone deletes a file or folder, it disappears from the workspace, but we keep it and its versions so it can be recovered, until the workspace is deleted. A workspace owner or admin can ask us to permanently delete specific files sooner; we do so within 30 days of the request.
- **Unfinished uploads** are deleted 24 hours after the last upload.
- **Data source results** shown in a chat are kept with that chat. Results no step used are deleted when the run ends.
- **Credentials.** A model provider key or data source is deleted when an owner or admin removes it. An API key is deleted when its owner or an admin deletes it, or when its owner leaves the workspace. A revoked runner's token stops working at once.
- **Google sign-in records** are kept until you disconnect Google or delete your account.
- **Session records**, with their IP address and browser, are kept while the session is active and deleted within 90 days after it ends.
- **Company lookups.** Each lookup's email address and IP address are kept for up to 30 days, then deleted. What we found on a website is reused for a day, so a second lookup of the same site doesn't read it again.
- **Server logs** are kept for up to 90 days, or longer when we need them to investigate a security incident.
- **Backups.** After we delete information from our live systems, copies in backups are deleted within a further 30 days.

### Deleting your account or workspace

- **Your account.** Email privacy@otterflo.com from the address on your account and ask us to delete it. We delete your account, your sign-in methods, your sessions and your API keys within 30 days. Content you added to a workspace belongs to that workspace, so it stays there, and your name may remain in its history (for example, on file versions you made).
- **A workspace.** A workspace owner can email privacy@otterflo.com to delete a workspace. Within 30 days we delete its content, including every file and file version, chat, task, comment, design, routine, connection and credential.
- **Leaving a workspace.** When you leave a workspace or are removed from it, your API keys for it are deleted and your runs in it are stopped. What you added stays with the workspace.

Before you delete anything, you can download your files from the app, or ask us for a copy (see "Your rights").

## Security

We protect information with measures that include:

- encrypted connections (HTTPS) between your device and Otterflo;
- passwords, API keys, runner tokens and sign-in codes stored only as hashes;
- model provider keys, data source passwords and routine webhook secrets encrypted with AES-256-GCM;
- the tokens Google returns when you sign in with Google stored encrypted, and never used for anything else;
- agents that run in isolated sandboxes, which never receive model provider keys and can reach only Otterflo's own services, plus the internet only when your workspace allows it;
- data source queries that run read-only, with masking applied before results leave the runner;
- short-lived tokens for file access, which expire within minutes;
- files stored separately for each workspace, with no sharing of stored data between workspaces; and
- access inside Program Alpha limited to the people who need it to run and secure the service.

No system is perfectly secure. If you find a security problem, please tell us at support@otterflo.com.

## International transfers

Program Alpha is based in the United States, and we and our service providers may process information in the United States and other countries. Where the law requires it, we protect transfers of personal information out of the EEA, the UK and Switzerland with appropriate safeguards, such as the European Commission's Standard Contractual Clauses and the UK addendum to them.

## Children

Otterflo is not for anyone under 16, and we don't knowingly collect personal information from children under 16. If you believe a child under 16 has given us personal information, contact privacy@otterflo.com and we will delete it.

## Your rights

Depending on where you live, you may have the right to:

- **access** the personal information we hold about you and get a copy of it;
- **correct** it (you can change your name and picture yourself under Settings > Account);
- **delete** it;
- **export** it in a portable format (you can download your files from the app at any time);
- **object to** or **restrict** some of our processing, including processing based on legitimate interests;
- **withdraw consent** where we rely on it; and
- **complain** to your local data protection authority.

To make a request, email privacy@otterflo.com. We may need to confirm that the request comes from you, usually by asking you to write from the email address on your account. We answer within one month, or sooner if the law requires. We won't treat you differently for using these rights. If your request is about content in a workspace run by your employer or another organization, we may refer it to them, because they control that content.

### California residents

The California Consumer Privacy Act, as amended by the California Privacy Rights Act, gives California residents the right to know what personal information we collect, use and disclose, and to have it deleted or corrected. In the last 12 months we collected the categories described in "What we collect": identifiers (such as your name, email address and IP address), customer records, internet and other network activity (such as session and usage records), and the content you put into Otterflo. We collect them from you, your workspace, your devices and, for the company lookup, public websites, and use them for the purposes in "How we use information". We disclose them to the service providers described in "How we share information".

We do not sell personal information, and we do not share it for cross-context behavioral advertising. We use account passwords and other sign-in information only to provide and secure the service. You can make a request yourself, or through an authorized agent, at privacy@otterflo.com. We answer within 45 days, and won't discriminate against you for using your rights.

## Changes to this policy

We will update this policy when our practices change, and change the date at the top. If a change is material, we will tell you by email or in the app before it takes effect.

## Contact

Program Alpha, Inc. operates Otterflo.

- Privacy questions and requests: privacy@otterflo.com
- Everything else: support@otterflo.com
