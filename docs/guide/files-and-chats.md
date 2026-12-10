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

## Home keeps what you open

Home is where your work collects. A chat you open on the Chats page, a task you open in Tasks and a design you open in Design also open as tabs in Home, behind the scenes: you stay where you are, and when you come back to Home they're all there, the one you opened last in view in each pane. A file you open from search (⌘K) or the Inbox does the same. Looking around (a board, a list) opens nothing; only opening an item does. Closing a tab in Home doesn't close anything elsewhere, and the other way round. A task is the same page in Tasks as in its tab here, and so is a project's `project.md` on the project's Overview: edit the title, the description and the properties in either place, together with whoever else has it open.

Home keeps up to 20 files and 10 chats open. Past that, the one you used longest ago closes, never the one in view, a file with unsaved changes or a chat an agent is working in.

## Preview tabs

A single click on a file in the side panel (Teamspaces, Private, Shared with you, a repo's files, a database's tables) opens it in a **preview tab**, its name in *italic*. The next single click replaces it, so browsing doesn't pile up tabs. There's one preview tab at a time.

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

## Messages while an agent works

You can keep writing while an agent works in the chat. The agent keeps going, and **Stop** stays where it is.

- **↵ (Send) steers it:** the agent reads your message after the step it's on, and changes course if it needs to. Until it does, your message waits at the end of the chat, marked **Sent while working**.
- **The queue button beside Send (or ⌥↵) queues it:** the agent gets it once its current work is done, as the next thing to do. Until then it waits at the end of the chat, marked **Queued**.
- **Take one back** with the **×** beside it, until the agent has it.
- **Stop** stops what you queued too: those messages stay in the chat as you wrote them, and the agent doesn't get them.
- Once the agent has it, your message shows where it came in, among the agent's work.
- In a shared chat, a message from someone else waits until the agent's current run ends, then starts the next one, which works with their access. It's marked **Starts the next run** until then.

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

The agent menu under the message box picks the agent and its model. With the built-in agent:

- **Auto** is first in the model list when your workspace can use more than one model. It picks the model for each thing the agent does: a quick model for a short question, a stronger one for analysis or a hard problem, one that sees images for a screenshot. A new chat starts on Auto until you pick a model; the menu remembers your pick.
- **Effort**, beside the agent menu, says how hard the agent thinks: **Low**, **Medium** (the default), **High**, **Extra high**, **Max** or **Ultra**. More effort takes longer and costs more; your run's budget still applies. **Ultra** uses the strongest model at its deepest thinking, and the agent checks its own work before it answers.
- A chat keeps the effort you picked for its next messages. Your own default is in Settings › Account, and the workspace's in Settings › Models. Task runs and routines pick an effort next to their model.
- On Auto, the chat shows a quiet line when the agent moves to another model, such as "Auto → claude-opus-5-5 · high".

## Closing and resizing

- **Close the chat** with the ✕ in its header: the file takes the whole width. **Show chat** in the file panel's tab bar, or ⌘J, brings it back.
- **Hide file panel** with the panel button in its tab bar, or ⌥⌘B: the chat takes the whole width and your tabs stay open. **Show file panel** in the chat's header, or ⌥⌘B again, brings it back.
- **Close the file** (the ✕ on its tab, or **Close files** for every tab): the chat takes the whole width.
- **Right-click a tab** (or focus it and press ⇧F10) for more: **Close others**, **Close to the right**, **Close all**, **Add to chat** (the file joins your message as a chip), **Add to Favorites**, **Copy link**, **Copy path**, **Show in side panel** and **Version history**.
- **Resize** by dragging the line between the chat and the file. Double-click it to go back to the default width.
