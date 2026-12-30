# Web shell

How a screen joins the web app (`apps/web`). The shell draws the frame: the left menu and a side panel over the workspace row, and the main view beside them. There's no title bar or status bar: each part's own header is the window's top row (`shell/window-chrome.tsx`), and the workspace row holds the workspace menu, the statuses, the agents at work and help. How it looks is in `docs/design.md`, "The frame". Screens plug into it through one registry list, `apps/web/src/shell/registry.ts`, and never edit the shell's own files.

## The frame

```
┌───────────┬─ Side panel header ─┬─ Pane headers (chat, tab bar, page) ──────┐
│   Logo    │ ▯ Title     ··· 🔍  │                                           │
│ Left menu │ Side panel (270)    │ Main view                                 │
│   (70)    │                     │                                           │
│           │                     │                                           │
├───────────┴─────────────────────┤                                           │
│  ⓐ  Workspace        ⟳  ≈ 2  ?  │                                           │
└─ Workspace row (70 + the panel) ┴───────────────────────────────────────────┘
```

| Part | Where it comes from |
|---|---|
| ⌘K palette (search too: there is no Search page), ⌘, for settings, workspace storage session | `shell/app-frame.tsx` (`AppFrame`): every signed-in page |
| The left menu, the side panel and the workspace row, ⌘B | `shell/app-frame.tsx` (`ShellLayout`): every activity |
| Left menu | `shell/left-menu.tsx` (`LeftMenu`). Its order is `menu` in the registry; what a click does, and which sections a person took out of it (`useMenuApps`), are in `shell/menu.ts`; Home's own page is in `shell/home-page.ts` |
| Side panel | The open activity's `sidePanel` component; whether it's open is in `shell/side-panel-open.ts`, its width in `shell/side-panel-width.ts` |
| A side panel's header: the button that hides it (⌘B), the activity's name and actions, ··· with its view options, then search (⌘K) | `shell/side-panel-header.tsx` (`SidePanelHeader`): every side panel uses it |
| The button of a hidden side panel, at the start of the page's top row | `LeadingPanelToggle` (`shell/window-chrome.tsx`) |
| Workspace row: the workspace menu, then the statuses, the agents at work and help | `shell/workspace-row.tsx` (`WorkspaceRow`, `RowSigns`) |
| The workspace menu | `shell/account-menu.tsx` in a browser and `features/desktop/account-menu.tsx` in the app. What both have, with "More detail" on top: `shell/workspace-menu.tsx`, `shell/more-detail.tsx` |
| Show and hide buttons for panels, the Layout submenu | `shell/layout-controls.tsx`, from what pages register in `shell/layout-store.ts` |
| Window chrome in the Otterflo app: the top rows' height and the line under them on the Mac (`WindowRows`), drag regions, room for the Mac's traffic lights, Windows and Linux window buttons (`slots.windowControls`) | `shell/window-chrome.tsx` |
| Main view | The open activity's routes. An address none of them has, and a page, a side panel or a chat that fails, change only their own place: the left menu and the rest stay (`shell/no-page.tsx`) |

## Settings

Settings is an activity like the others, opened from the workspace menu and with ⌘,. Its pages are listed once, as plain data, in `features/settings/settings-nav.ts`, and one function there, `settingsFor`, says who sees which: owners and admins, the server's admins, the Otterflo app, a hosted or an own server. Three places draw that list: the side panel, "Settings" in the page's top row while the side panel is hidden, and ⌘K. An address opens its page whoever types it, and the page says what a person can't change there.

`features/settings/settings-main.tsx` holds the page's top row and the one box every page scrolls in. The container named `page`, which the pages measure (`@max-[620px]/page:`), is there too: how wide a page is depends on the side panel and on the chat beside it, so a page never asks for the window's width. A page gets no top row, no scrolling box and no container of its own. What it opens at its side is a `PageDrawer`, which stays inside the page.

To add a page: its route in `features/settings/activity.tsx`, its name in `SettingsPage` (`lib/links.ts`), and its line in the list.

## Adding an activity

1. Write the activity in your feature folder, such as `src/features/chats/activity.tsx`:

   ```tsx
   import { createRoute, type AnyRoute } from "@tanstack/react-router";
   import { menuIcon } from "@/features/icons/drawings";
   import { defineActivity } from "@/shell/activity";

   export const chatsActivity = defineActivity({
     id: "chats",
     label: "Chats",
     icon: menuIcon("chats"), // a colorful icon (docs/design.md, "Colorful icons")
     path: "/chats",
     sidePanel: ChatsSidePanel,
     useBadge: undefined, // or a hook returning a count, as the Inbox does
     routes: (parent: AnyRoute) => {
       const chats = createRoute({ getParentRoute: () => parent, path: "/chats", component: ChatsHome });
       // `{title}-{id}`: read it with idFromSlug (lib/links.ts).
       const chat = createRoute({ getParentRoute: () => chats, path: "$chat", component: ChatView });
       return [chats.addChildren([chat])];
     },
   });
   ```

2. Put it in `menu` in `shell/registry.ts`, at the `top` or the `bottom`. The order of the two lists is the left menu's order, which a test pins, because people find a section by its place. ⌘K has every section under "Go to".

A section doesn't have to be in the menu. Put it after the menu's in `activities`, as Settings is: its addresses, its side panel and its place in ⌘K work the same, and nothing in the menu is marked while it's open.

A person can take some sections out of their own menu, with the switches on the page Apps (`features/apps`): those in `MENU_APPS` (`shell/menu.ts`). `useMenuApps()` says which are `hidden`, and has `setInMenu(app, on)`. That is null while nobody knows yet what is hidden, and on a server that doesn't keep it: draw no switch then. The list is in the person's UI settings (`menu`, contracts/side-panel.md), and `useMenuSettings` (`features/side-panel/ui-settings.ts`) is its one reader and writer. A section that isn't in the menu is out of nothing else: no route, link, key or command asks. To let people take out another one, add its id to `MENU_APPS` and to the API's list, the section to `features/apps/apps.ts`, and a card for it to the page.

The shell gives each activity a pathless layout route tagged with its id, and makes your routes its children. That is how it knows which activity is open: no path matching. Every activity sits under the workspace's route, `/w/$workspace` (contracts/web-addresses.md), so `path: "/chats"` is `/w/{slug}/chats`, and the workspace in the URL is the one the page acts in.

Most pages fetch their code when they are first opened, with `lazyRouteComponent`. When that can't be had, the page says so in its place. Offline it says that, and it opens by itself once there is a connection (`shell/page-code.ts`). What features add to the frame (`overlays` and the statuses) fails one by one too, with a notice (`shell/frame-parts.tsx`). **Try again** loads the whole app, and asks first whether it answers: otherwise the browser would show a page of its own.

### Links

Build every link with `lib/links.ts`, never as a fixed path: `navigate(at.chat(chat))`, `<Link {...at.settings("members")} />`, `urlIn(workspace.slug, at.file(node))` for a link people copy. A target is a route template (`/w/$workspace/chats/$chat`) and its params; the workspace comes from the current address. Items with a name (files, chats, tasks, projects, teams, data sources) have a readable part and their id (`launch-plan-4f0e…`): read the id with `idFromSlug`, never the name, and put an old name right with `useCanonicalAddress` (`lib/use-canonical-address.ts`). `src/__tests__/workspace-links.test.ts` fails on a fixed path.

### Opening things

An item opens in the activity the person is in when that activity can show it, otherwise in its own (contracts/web-addresses.md, "Where things open"): a task opened from a chat in Files opens its task page in Files, the same chip in Chats opens Tasks. Never open a task, file, design, folder, chat, routine or plugin with a fixed `at.task(...)` or `at.design(...)`: ask `useOpenItem()` (`shell/use-open-item.ts`), which reads the activity the tab shows from `CurrentActivityContext` and gives `open(item)`, `openNode(nodeId)`, `openRef(ref)` and `href(item)` for the link. Plain code takes `openingOf(from, item, { tree, chat })` and `openingHref` from `shell/open-item.ts`. A screen's own address (its canonical address, Copy link of what it shows) and explicit ways such as Open in Design stay direct.

### Side panels

The side panel is a 270px column to start with, its line included. People resize it from 200 to 480, one width for every activity, kept on the device. Start it with `SidePanelHeader`, and build the rest from the shared parts for side panels (docs/design.md, "Shared parts"):

```tsx
<SidePanelHeader menu={/* items of its ···, or leave it out */}>
  Chats {/* its actions: ghost icon buttons */}
</SidePanelHeader>
<SidebarContent>…</SidebarContent>
```

The shell's `<aside>` around it is the container `panel` (`@container/panel`), so a row can take less room in a narrow one.

A panel with sections doesn't put this together itself. `ActivitySidePanel` (`features/side-panel/activity-side-panel.tsx`) is the header, the rows that stay on top, and sections that people fold, move and drag. Their order and the folded ones are the person's own, kept under `activity` (`features/side-panel/sections.ts` has each activity's sections in their first order).

```tsx
<ActivitySidePanel
  activity="routines"
  title={<span className="truncate">Routines</span>}
  pinned={
    <PinnedRows>
      <NewRow label="New routine" onOpen={startNew} />
    </PinnedRows>
  }
  sections={[
    { id: "views", label: "Views", Body: Views },
    { id: "teamspaces", label: "Team Folders", Body: ByTeam, useVisible: useHasTeamFolders },
  ]}
/>
```

A section is only its `Body` and a few hooks (`features/side-panel/registry.ts`): whether it shows, a link at the end of its name such as See all, its **···** items, and the newest thing in it for the dot of a folded one. Its rows come from here:

- **Team folders that filter the page.** `<TeamFolders filter={useTeamFilter()} all="All folders" count={(team) => …} />` draws each folder in its box, as a link. The choice is `?team=` in the address, so Back, a reload and a copied link keep it. The page beside it calls `useTeamFilter()` too: `team` is the folder to filter by and to name, `choose(null)` shows everything again. A route with a `validateSearch` has to let `team` through. With `page`, the folders lead to that page from anywhere in the activity (`useTeamFilter({ page: at.designs() })`), and `words` are other things the page lets `?team=` say.
- **Team folders that open in place.** `open`, `onToggle` and `rows` on the same `TeamFolders`; `usePanelOpen(activity, workspaceId, defaults)` keeps which are open on the device. In the boxes go `TeamBoxRow`s, `<ChatRows boxed />` or a `<PanelNote boxed>`.
- **A tree under each team folder**, with its projects: `teamspaceNodes` makes the rows and `PanelTree` draws them in the folders' boxes, with the keys of a tree.
- **Chats:** `<ChatRows label="Pinned chats" chats={pinned} />`. The caller says which chats and in what order; the row knows the rest: what a chat is about, who it waits for, its menu, and which one is on screen.
- **No rows yet:** `PanelLoading`, as high as the rows that come, `PanelError` with Try again, and `PanelNote` for a quiet sentence (`features/side-panel/panel-state.tsx`).

The arrow keys go through all rows of the panel, from one section into the next, without a section doing anything for it. In development builds `/dev/side-panel` shows the rows of a chat and the team folders in every width and state, light beside dark.

⌘B, or clicking the open activity again, hides and shows the panel. On Home with a file or a chat open, that click goes to Home's own page first. An activity without a `sidePanel` has the page right beside the left menu, and ⌘B does nothing there (`shell/side-panel-open.ts`).

### Main views

- Fill the height: the main view is a flex column; use `flex-1 min-h-0` and scroll inside.
- Start with `PageTop` (`shell/page-top.tsx`), the page's top row.
- Work at 490px: that is a page's width beside a chat in a 960px window. Use container queries, not the window's width.
- For two panels side by side, use `SplitView` from `shell/split-view.tsx` (the primary view takes the rest; the secondary panel has a width the person drags, remembered per `storageKey`).
- Shortcuts on buttons need a scope. Wrap the view in `<ShortcutScope page>` if its buttons have page-wide keys (docs/design.md, "Keyboard shortcuts on buttons").

## Slots

Some parts of the shell belong to a feature. The registry's `slots` object holds them (`shell/slots.ts`), and the shell reads them with `useShellSlot`: `overlays` (dialogs and keys on every signed-in screen), `windowControls` (the window's own buttons, on Windows and Linux) and `workspaceMenuItems`.

## The chat beside the page

One chat stands beside the page in every section but Chats, where it is the page. The frame draws it once, around the page (`ChatBeside`, `features/chats/beside/chat-beside.tsx`), and it stays the same component as the person moves. A page draws no chat, and keeps no answer of its own to which chat is there.

- **The address says which chat it is:** `?chat=<id>`, or `?chat=new` for one nobody has written in yet. On Chats it is the page's own address, with `?file=` for what stands beside it. Moving to another section takes `chat` along by itself; links and `navigate` calls never have to name it. The workspace's route reads it for every page, so a page's own `validateSearch` doesn't name `chat`: a key it returns empty would take the chat away.
- **Whether a chat is there** is the person's choice. Closed, it stays closed until they open one. So a page never opens a chat on its own, only on a click or a key of theirs.
- **A chat counts once it has loaded** (`chatIsHere` in `remember.ts`): only then is it the last one they had, and the column open again. One they can't open says why where they asked for it, and one alone does. One that only came with a page's address goes without a word, and the chat before it is back (`outOfReach` in `moves.ts`).

What a page does with it (`features/chats/beside/`):

| Need | Use |
|---|---|
| Which chat is on screen, show one, close it, close the page | `useChatBeside()`: `chat`, `alone`, `visible`, `show(chat, options)`, `close()`, `closePage()` |
| The top row, with the chat's button or the page's × | `PageTop` (`shell/page-top.tsx`), or `WindowControlsSlot` at the end of a row of your own |
| Say what the page is about, and the folder a new chat beside it works in | `usePageAbout({ kind, id, label }, folderId)`: `kind` and `id` as the API's `about` has them, `label` the words on the chip. The message box draws the icon from the kind and the id; `icon` (14px) is for one it can't know, such as the one somebody picked for a task |
| Say what the person pointed at on it, which wins | `usePointedAt({ kind, id, parts, label, onClear })`, null when nothing is |
| Ask from the page: a small box at a thing, an empty page's line | `useAskHere()`: `ask({ text, about })` goes to the chat on screen as if typed there, or opens one; `fresh` always starts a new one |
| A link to a thing with a chat of its own | `useOwnChat()`: `search: { ...ownChat(item.chatId) }` |
| A page with nothing in it yet, which has its own line to ask in | `useEmptyPage()` |
| Show something in the chat's place for a moment, such as a history | `useChatBeside().lend({ title, content })`; its × or `giveBack()` returns the place |
| Be up to date after an agent's step | A line in `features/chats/tool-refresh.ts`: the tool, and the queries to ask again |

Opening a chat is a link and nothing else: `at.chat(chat)`, or `useOpenItem()`, which shows it beside the page the person is on.

## Command palette

`commandSources` in the registry is what ⌘K searches. A source is `{ id, order, useGroups(query) }`, where `useGroups` is a hook returning `[{ heading, entries }]`. Files are `order` 10, so they come first; chats should be 20. The sections are 50, and the pages of Settings 55, found by their names and by what people call what is on them (`also` in `settings-nav.ts`). Entries have a `label`, optional `highlight` ranges (use `rankByMatch` from `shell/commands.ts`), an `icon`, gray `meta`, and `run(event)`; `event.altKey` means "open to the side". Optional: `opens` (the item the row opens, `OpenItem`: the search preview shows it, and opening it keeps the query as a recent search), `description` (a second line), `keepOpen` (runs with the palette left open) and `passive` (never highlighted on its own).

Search is part of the palette since the Search page went (2026-12-08): the registry's `paletteSearch` (`features/search/palette.tsx`) adds the filter chips under the field (a kind and a teamspace), the results the API finds (they join the sources' groups by heading, so "Files" results land in Files; a row listed already keeps its place), Otterflo's answer above the rows, recent searches, and the preview of the highlighted row in a wide window. With a filter chip on, only search's rows show. `/w/{slug}/search?q=&kind=&team=` (`features/search/route.ts`) opens the palette over Home with those filled in.

## Statuses and the workspace menu

There's no status bar. `statusItems` in the registry lists the statuses in the workspace row, left of the agents at work and help. While the side panel is hidden the row is only the workspace's square, and they stack above it. Each is a small icon with its words in the tooltip (`StatusIcon`, `shell/status-icon.tsx`), or nothing when it has nothing to say: sync shows nothing while every file is synced. The presence item shows everyone else in the workspace from the live view (`features/live`, `contracts/live.md`) as tiny faces and opens who's here; it renders nothing while you're alone or live is off.

Agents at work are a button of their own (`AgentsAtWork`, `features/runs/running-popover.tsx`), there only while one works. It and every other "agent at work" mark follow the runs store, which the Inbox's `useBadge` keeps on the workspace's real runs. The left menu calls that hook once, on every page of the shell.

"More detail", on top of the workspace menu, is the person's own choice of how much the pages show. Read it with `useView()` (`lib/theme/view.ts`); a second switch for it uses `useMoreDetail()` (`shell/more-detail.tsx`), which saves one choice at a time.

`slots.workspaceMenuItems` adds a feature's own items to the workspace menu: Layout, for the chat and the page beside each other.

The row's menus close when a shortcut does something, such as ⌘, or ⌃2, which the workspace menu says itself (`useRowMenu`, `shell/use-row-menu.ts`).

The statuses, the agents at work and help are built anew when the side panel hides or shows, because they move from the row into the column. What has to outlast that isn't kept in them: help's list of shortcuts and its feedback form are one of `slots.overlays` (`HelpDialogs`, `shell/help-menu.tsx`). The keyboard goes along: the button that had it, or whose menu was open, has it in the other place (`shell/keep-focus.ts`).

## What the shell provides

| Need | Use |
|---|---|
| The person and workspace | `useActiveWorkspace()` (`lib/api/use-workspace.ts`): the workspace in the URL, as the frame chose it, which always matches the storage session, even mid-switch. Don't take the workspace from the `me` query, or the session's active workspace, in a screen. |
| The file tree, live | `useTreeState()`, `useTreeSyncStatus()`, `useWorkspaceStorage()` (`lib/storage/workspace-storage.tsx`) |
| Opening anything | `useOpenItem()` (`shell/use-open-item.ts`): where it opens from the activity the tab shows ("Opening things" above); `useFileActions().open(nodeId)` in the files feature does the same for nodes |
| Agents at work, writes in flight | `useAgentActivity()`, `useSyncActivity()` (`shell/runtime/workspace-runtime.tsx`); report run activity with `useWorkspaceRuntime().agentActivity.report(...)` |
| Who's here, and following | `usePresence()`, `useNodePresence(nodeId)`, `useFollow()` (`features/live/hooks.ts`); `<DocPresence nodeId />` puts the faces and the follow chip in a file's header. Empty while live is off |
| Opening the palette | `useCommandPalette().open(query, { filters, search })`; a link to a search: `at.search()` with `search: { q, kind, team }` |

## Checks

`src/shell/__tests__/registry.test.ts` checks the registry (unique ids and paths, the left menu's order, Settings outside it) and that each activity's routes report the right open activity; `open-item.test.ts` and `open-routing.test.ts` check where each kind of item opens from each activity. `features/settings/__tests__/settings-nav.test.ts` checks who sees which page of Settings, and that each has an address of its own. Run `pnpm --filter @otterflo/web test` after editing the registry.
