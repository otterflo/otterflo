# A file and a chat side by side

When you open a file, Otterflo shows it next to your chat, so you can ask an agent about the file while you read it.

## Where things sit

- **The chat sits in the center** and the file opens in a panel on the right, about 500 pixels wide.
- **Swap sides** with the ⇄ button in the file panel's tab bar: the file moves to the left and the chat to the right. Press it again to put them back. **Swap sides** is also in the workspace menu (your workspace's name at the bottom left), under **Layout**, with **Chat and file**, **File only**, **Chat only** and **Reset layout**.
- Otterflo remembers which side you picked for you, on every device you sign in on.

## Opening things

- **A file from a chat** (a file an agent mentions, an attachment, a changed file) opens in the file panel, beside the chat. If you'd hidden the file panel, it shows again.
- **A chat from a file** (a chat that used the file) opens beside the file, on the other side.
- **A new chat about the file you're reading:** with no chat beside it, the chat button at the left of the file's buttons (the chat bubble with a +), or ⌘J, opens a New chat with the file already in your message. With chats open but hidden, the same button (or ⌘J) shows them again.

## The bar above a file

Every open file has the same bar above it: a document, a sheet, a design, a task, a code file or a picture.

- **At the left, where it is:** its team folder, its folders and its name, with the star that adds it to Favorites. In a narrow pane the folders in the middle fold into **…** (click it to reach them), then the name shortens.
- **Who's here:** the faces of the people and agents in the file.
- **Saved**, **Saving…**, or **Not saved** with **Retry**. Beside a chat, Saved is just a check.
- **Two views of the file**, side by side: **Page** and **Markdown** for a document, **Task** and **Markdown** for a task, **Table** and **CSV** for a CSV file, **Design** and **HTML** for a design. ⇧⌘M switches a document, a task or a design. A text or code file opens in **View**, read only; choose **Edit** to change it. Pictures and PDFs have no views to switch.
- **Open in Design**, on a design open beside the tree: the design full width in Designs.
- **Ask about this file** (the chat bubble): the file joins your message in the chat beside it, or starts a New chat about it.
- **···** has the same items for every file: **Change icon**, **Copy link**, **Download**, **Version history**, **Rename**, **Move to…** (another folder in the same team folder) and **Delete**, which asks first. A design adds **Undo**, **Redo**, **New artboard** and **Zoom to fit** at the top, a document its **Doc keys** and a table its **Table keys**. What you can't change in a folder you can only read is grayed out.

## Home keeps what you open

Home is where your work collects. A chat you open on the Chats page, a task you open in Tasks and a design you open in Design also open as tabs in Home, behind the scenes: you stay where you are, and when you come back to Home they're all there, the one you opened last in view in each pane. A file you open from search (⌘K) or the Inbox does the same. Looking around (a board, a list) opens nothing; only opening an item does. Closing a tab in Home doesn't close anything elsewhere, and the other way round. A task is the same page in Tasks as in its tab here, and so is a project's `project.md` on the project's Overview: edit the title, the description and the properties in either place, together with whoever else has it open.

Home keeps up to 20 files and 10 chats open. Past that, the one you used longest ago closes, never the one in view, a file with unsaved changes or a chat an agent is working in.

## Preview tabs

A single click on a file in the side panel (Team Folders, Private, Shared with you, a repo's files, a database's tables) opens it in a **preview tab**, its name in *italic*. The next single click replaces it, so browsing doesn't pile up tabs. There's one preview tab at a time.

The preview tab stays (its name goes upright) when you double-click the tab or the file, start editing it, or choose **Keep open** from the tab's right-click menu. A file opened any other way stays from the start: from search or ⌘K, Favorites, Home, a link in a document or a chat, a chip in a chat, **New**, an upload or Version history. A file already open in a tab that stays just comes forward.

Chats work the same way: a single click on a chat in the side panel's Chats opens it in the chat's preview tab, its title in italic, and the next single click replaces it. It stays when you double-click the tab or the chat, write in it, or choose **Keep open**; a chat opened any other way (the Chats page, search or ⌘K, a link, Home's ask box, **+**, a notification, the Inbox) stays from the start. A new chat is never a preview.

Turn this off in **Settings › Account › Appearance › Open in preview tabs**; then every file and chat you open stays. The setting is for this device.

## Chat tabs

The chat beside your files has tabs, like the files do. Each open chat is a tab; **+** after the last one starts a new chat.

- **A chat opens in a tab** from the side panel's Chats, the Chats page, search or a link. If it's open already, its tab comes forward. A new chat you haven't written in yet is the only tab a chat takes the place of.
- **⌘-click** a chat in the side panel (or middle-click it) to open it in a tab behind the one you're reading.
- **A tab with the moving dots** has an agent at work. **A blue dot** means something happened there since you last looked, such as an agent finishing.
- **Closing a tab** doesn't stop an agent working in that chat; the chat stays in Chats. Close the last chat tab and the chat closes; with no file open either, Home shows its New screen (the greeting and the ask box), also after a reload.
- **Right-click a tab** for **Close**, **Close others**, **Close to the right**, **Close all**, **Add to Favorites**, **Copy link**, **Rename**, and **Pin**, **Archive** or **Delete**.
- **⌘W** closes the tab in view of the chat or the file panel, whichever you're in, and **⌃Tab** and **⌃⇧Tab** move between its tabs. In a browser, the browser may keep these keys for its own tabs; in the desktop app they always work.
- Your open chats come back when you return, on this device.

The chat's buttons sit at the right of its tabs: **···** (open in Chats, rename, start fresh and more), share, the agent's session (ready, paused or resuming: point at it to see), and close or show the file panel. Earlier chats are in the side panel's Chats (**Show more**), the Chats page (its **Show** filter has **Archived**), and ⌘K.

## The message box

Above the box:

- **Focus** keeps the chat within one of your team folders or projects, or **All of** your workspace. The menu lists your team folders and the projects you can open in each one; search them by name. **New project** makes one, and **Manage projects** opens the projects page. A chat you start from a team folder's ask box is focused on that team folder. It shows once your server has chat focus.
- **Where** says where the message's run goes, with a dot for its state: green when it's ready, amber while it waits (a Mac asleep), gray when it's away. **Automatic** follows your run order. It shows when you have somewhere besides Otterflo cloud: your team's servers, your own Mac or server.

In the box, under your message:

- **+** adds files: **Upload files** (⌘U) picks them from your computer, as pasting or dropping them does, and **Add files from the workspace** opens the @ list.
- **Tools** (the sliders): **Access** says who can see the chat, **Only you** or **Specific people**, and **Share with people…** opens the chat's sharing, as its header's share button does. **Use Private files** lets the agent read your own files in this chat. A dot on the button means one of them is on.
- **The model picker** shows the agent or model for your next message. The otter on a blue tile marks Otterflo’s own agent.
- **Mode**, at the right, says how the run goes about changes. **Auto** (the default) works on its own and asks before anything destructive. **Ask** asks before each change: its cards offer **Allow once** and **Deny**, never **Always allow**, and the run's steps say **Ask** beside the model. **Plan first** plans and waits for your approval before it changes anything. The chat keeps its mode on this device. Plan first runs on Otterflo's runners and your team's servers, not yet on your own computer, server or cloud machine: there the menu says so, and the message goes in Auto.
- **The mic** turns what you say into text, where your browser or workspace can.
- **Send** is the round up arrow. Click it or press Enter to send; ⌘↵ (Ctrl ↵ on Windows and Linux) sends too. Shift + Enter adds a line. While an agent works, **Stop** and the queue button sit beside Send.

Every menu works from the keyboard, and the focus goes back to your message after a pick.

When an agent asks for your OK in the chat, ⌘↵ in an empty message box allows it once, and ⌘⌫ opens **Deny**. With a message in the box, those keys are for the message. An email, a post or a change in a connected app is answered on its card only: click the card first to use its keys.

## When an agent finishes

In your own chat, once the agent is done, its steps fold into one quiet line over its answer: **Worked for 42 seconds** (or **Claude Code worked for 2 minutes** with another agent). Click it to see the steps again; point at it for the plan, tokens and cost. Shared chats keep the full header. While something it changed still waits for you, **View changes** sits at the right of that line: it opens the first of those things with its changes.

What it changed that still waits for you sits in a card under the answer, with **Rewind** and **Keep** beside each. Under each name, a line says what changed:

- **A page:** how many passages changed, and the heading above the first: **1 change · Shipping deadline**.
- **A sheet:** how many cells changed, and their column, by its header when it has one: **3 changes · Reorder**, or **Columns D and E**. Changes across many columns name their rows instead.
- **A design:** shows as the design, all its files in one row, with the layer that changed: **1 change · Headline**.
- **A task it made:** shows as the task, with its status and its key: **New task · HC-32**.
- **A file it made:** **New page**, **New sheet** or **New file**, and its folder.

Until the line is read, and for files it can't read (an image, a PDF), it says who changed the file and where it is. Click a name to open it with its changes. The files you've already decided on show as chips.

Under every finished answer is a row of small buttons:

- **Copy** copies the answer as Markdown.
- **Good answer** and **Bad answer** (the thumbs) tell how it did. Your pick turns blue, and only you see it. Click it again to take it back.
- **···** has **Copy as plain text**, **Copy link to the chat**, **Open in Chats** when the chat sits beside your files, and, on hosted Otterflo, **Report a problem**, which opens the feedback form with the answer attached. You can take the answer off before you send it.

At the right, **2 sources ›** with small logos says what the agent used: plugins, data sources, web pages and searches, and the files it read. Click it for the list; a page, a file or a data source opens from there. There's no sources button when it used none of these.

### Records in an answer

When an answer lists the workspace's own things (tasks, projects, designs, files, folders, chats, routines, plugins and tables), the list shows as one card with a row for each:

- **A row** shows the record's icon, its name (a task's key and title), what else matters (its team, its folder, how many artboards), the person on it or a small picture, and one fact at the right: a due date, **Working**, **Run failed**, **3/8 tasks**, **Edited 2h ago**, **Next Mon**.
- **Click a row** to open it in place: what the agent said about it, then a glance at the record itself, then a button that takes you there. A task in review shows the pictures its run changed and **Review**; a task whose run failed shows what went wrong and **See the run**; a project shows its tasks split by where they stand, with **View tasks** and **Open project**; a design shows its picture; a page its first lines; a folder what's inside; a chat its last message; a routine its last runs; a plugin what agents may do with it; a table its first rows.
- **Point at a row** for an arrow at its right that goes straight to the record.
- **Related tasks** the agent names together, such as MKT-2 to MKT-5, are one row; open it for a row per task.
- An answer about one record opens it for you. Rows you open stay open when you come back to the chat, on this device.
- A record you can't open shows **Not shared with you** and its team. One that's gone shows as the agent wrote it.

A record named inside a sentence shows as a link with its icon: click it to open the record, or point at it for its details. Pages and tasks do the same (see "Links in pages and tasks").

### Records from plugins

When an agent reads something from a plugin or a connection (an email, a deal, an invoice, an event, an issue, rows from a database), the answer shows it as a card, open with all its details, because it lives only in the chat until you save it:

- **The strip on top** says where it came from (**From Mail · sam@acme.example**) and, at the right, **Not saved** or **Saved to** and the file's path. Click the path to open the file.
- **The card** shows the record's title, its time or amount, and its details: who it was sent to, the text, the attachments, or its fields laid out in a grid, with the agent's note under them.
- **Save to Files** writes it as a page in your **Private** folder, named from its title. Once saved, the card closes to one row, like the workspace's own items; click it to open it again.
- **Make a task** opens the new task dialog with the record's title and details filled in.
- **Open in Mail** (or the plugin's name) opens the record in the plugin itself, in a new tab.

Many records of one kind show as one table, every row shown (after 50, **Show more**). Click a row for its full text. **Save as table** writes them as a sheet (CSV) in your Private folder, and **Make tasks** makes one task per row in the team you last made a task in, after you confirm.

Saved and made show on the card in the browser where you did it; the file and the tasks are in the workspace for everyone they're shared with.

## Messages while an agent works

You can keep writing while an agent works in the chat. The agent keeps going, and **Stop** stays where it is.

- **↵ (Send) steers it:** the agent reads your message after the step it's on, and changes course if it needs to. Until it does, your message waits at the end of the chat, marked **Sent while working**.
- **The queue button beside Send (or ⌥↵) queues it:** the agent gets it once its current work is done, as the next thing to do. Until then it waits at the end of the chat, marked **Queued**.
- **Take one back** with the **×** beside it, until the agent has it.
- **Stop** stops what you queued too: those messages stay in the chat as you wrote them, and the agent doesn't get them.
- Once the agent has it, your message shows where it came in, among the agent's work.
- In a shared chat, a message from someone else waits until the agent's current run ends, then starts the next one, which works with their access. It's marked **Starts the next run** until then.

## A chat's focus

A chat can work within one of your team folders or projects. Pick it with the focus chip above the message box; **All of** your workspace (such as **All of Acme**) takes it off.

- **The agent works there:** it's told the folder to work from, and gets that team folder's Guide and memory. For a project it's also told to start from the project's project.md, and gets the project's memory and its team folder's, as an agent working on one of the project's tasks does.
- **What you can pick:** the team folders you're in, and the projects you can open. Only the person who started the chat changes its focus.
- **The chat follows the folder:** rename or move the project and the chat goes with it. If it's deleted, or you lose access to it, the chat works in the whole workspace again.
- **In a shared chat**, the agent gets the focus only when everyone who reads the chat can open it, and only when the person whose message it answers may have it.

## Dictation

Talk instead of typing: the mic under the message box turns what you say into text where your cursor is.

- **Click the mic** (or press ⌘⇧., Ctrl Shift . on Windows and Linux) and talk. The mic shows how long you've been talking and a level that moves with your voice; Send waits while it records. **Click it again** (or press the keys again) to stop: your words go into the message for you to read and change before you send it. **Esc** cancels, and nothing is sent.
- **The arrow beside the mic** opens its menu: a meter that moves when your microphone hears you, your microphones (the one in use has a check), and **Language**. **Auto** tells the language by itself; pick one when it guesses wrong. Otterflo remembers both for you on this device. Your browser shows the microphones' names once you've allowed Otterflo to use one.
- A dictation stops itself after 10 minutes, and what you said until then goes in.
- **What happens to the recording:** it goes to the workspace's dictation engine to be turned into text, and Otterflo never stores it. It counts in Settings › Usage as **Dictation**, at what it costs, like other AI use.
- **Without an engine,** the mic uses your browser's own speech recognition, which may send your voice to the browser's maker, and says so when you point at it. Your words appear as you speak. Where the browser has none either, there's no mic.

### Dictation engines

Settings › Models has a **Dictation** section: the engines that turn the mic into text in this workspace, what each costs a minute, and which one is **In use**.

- **Engines:** an owner or admin can **Add speech provider** there: ElevenLabs, AssemblyAI or Deepgram, with the provider's API key (stored encrypted; nobody sees it again), and a base URL only for a proxy or a regional address. The workspace's OpenAI key (Providers, above) transcribes too, and so does an OpenAI-compatible server that lists a transcription model (a self-hosted Whisper server, Groq).
- **Order:** with no pick, the engines go best quality per dollar first: ElevenLabs, AssemblyAI, OpenAI, Deepgram, then an OpenAI-compatible server. With two or more, **Engine** picks the one that goes first (owners and admins). When an engine is out or refuses its key, the recording goes to the next one.
- **None of its own:** a workspace on Otterflo Cloud's models uses Otterflo Cloud's dictation. Otherwise the mic uses the browser's own speech recognition, as above.
- Removing a speech provider (**⋯ › Remove**) deletes its key; dictation moves on to the next engine.
- **The first time,** your browser or the desktop app asks to use the microphone. If you said no, the mic tells you where to allow it: the site's settings in your browser's address bar, or on the Mac, System Settings › Privacy & Security › Microphone.

## Model and effort

The model picker under the message box picks the agent and its model, in one list you can search:

- **Auto** is first when your workspace can use more than one model. It picks the model for each thing the agent does: a quick model for a short question, a stronger one for analysis or a hard problem, one that sees images for a screenshot. A new chat starts on Auto until you pick a model; the picker remembers your pick.
- **Your favorites** come next. Point at a model (or move to it with ↑ ↓) and choose **Add to favorites** in the panel beside the list. Favorites are yours, on this device.
- Then the built-in agent's models by provider, then the other agents (Claude Code, Codex and the rest), each with its models. Each model shows its price per million tokens, input / output, when Otterflo has one, and **Included** when it's one of your deployment's included models.
- The panel beside the list tells you about the model you're on: its agent and provider, its price, and, for the built-in agent, **Effort**.
- **Effort** says how hard the agent thinks: **Low**, **Medium** (the default), **High**, **Extra high**, **Max** or **Ultra**. More effort takes longer and costs more; your run's budget still applies. **Ultra** uses the strongest model at its deepest thinking, and the agent checks its own work before it answers. The button under the message box shows the model and effort, such as "Auto · Medium".
- A chat keeps the effort you picked for its next messages. Your own default is in Settings › Account, and the workspace's in Settings › Models. Task runs and routines pick an effort next to their model.
- On Auto, the chat shows a quiet line when the agent moves to another model, such as "Auto → claude-opus-5-5 · high".

## Links in pages and tasks

Name something from your workspace in a page, a task's description or a comment, and it shows as a link with its icon:

- **A task's ID**, such as MKT-4, links to the task. Its icon shows where the task stands.
- **A path**, such as /Marketing/launch/plan.md, links to the file, folder, design or project, and shows its name.
- **A link you wrote yourself** keeps your words.

Click a link to open it, or point at it for a task's title, status, person and due date, or a file's full path. What you wrote doesn't change: put the cursor in the link to see it and edit it.

Something that isn't there, or that you can't open, stays plain text.

Type **@** to find a task or a file by name and add it. Tasks come first; a task's ID works too.

## Closing and resizing

- **Close the chat** with the ✕ in its header: the file takes the whole width. **Show chat** in the file panel's tab bar, or ⌘J, brings it back.
- **Hide file panel** with the panel button in its tab bar, or ⌥⌘B: the chat takes the whole width and your tabs stay open. **Show file panel** in the chat's header, or ⌥⌘B again, brings it back.
- **Close the file** (the ✕ on its tab, or **Close files** for every tab): the chat takes the whole width.
- **Right-click a tab** (or focus it and press ⇧F10) for more: **Close others**, **Close to the right**, **Close all**, **Add to chat** (the file joins your message as a chip), **Add to Favorites**, **Copy link**, **Copy path**, **Show in side panel** and **Version history**.
- **Resize** by dragging the line between the chat and the file. Double-click it to go back to the default width.
- **A task's Properties**, at the right of its page, resize the same way: drag the line at its left edge, or double-click it for the default width. Every task uses the width you last chose.
