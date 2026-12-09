# Web shell

How a screen joins the web app (`apps/web`). The shell draws the frame from the Paper boards (W03 to W05): the activity bar and a side panel over one footer row, and the main view. There's no title bar or status bar: each pane's own header is the window's top row (`shell/window-chrome.tsx`), and the footer row across the activity bar and the side panel holds the workspace menu, the statuses and help. Screens plug into it through one registry list, `apps/web/src/shell/registry.ts`, and never edit the shell's own files.

## The frame

```
┌──────────┬─ Side panel header ─┬─ Pane headers (chat, tab bar, page) ──────┐
│ ▯ (⌘B)   │ Title · 🔍          │                                           │
│ Activity │ Side panel (280)    │ Main view                                 │
│ bar (60) │                     │                                           │
│ Running  │                     │                                           │
├──────────┴─────────────────────┤                                           │
│  ⓐ  Workspace ⌄          ⟳  ? │                                           │
└─ Footer row (60 + side panel) ─┴───────────────────────────────────────────┘
```

| Part | Where it comes from |
|---|---|
| ⌘K palette (search too: there is no Search page), workspace storage session | `shell/app-frame.tsx` (`AppFrame`): every signed-in page |
| A side panel's header: the activity's name and actions, then search (⌘K); the side panel's hide and show button (⌘B) is the activity bar's top slot, on every screen, so the items never move (every activity in the bar has a side panel) | `shell/side-panel-header.tsx` (`SidePanelHeader`): every side panel uses it |
| Show and hide buttons for panels, the Layout submenu | `shell/layout-controls.tsx`, from what pages register in `shell/layout-store.ts` |
| Window chrome in the Otterflo app: drag regions, room for the Mac's traffic lights, Windows and Linux window buttons (`slots.windowControls`) | `shell/window-chrome.tsx` |
| Activity bar, side panel and the footer row under both | `shell/app-frame.tsx` (`ShellLayout`), `shell/side-panel-footer.tsx` (`ShellFooter`): activities with `placement: "shell"` |
| Side panel | The open activity's `sidePanel` component |
| Main view | The open activity's routes |

Activities with `placement: "page"` (Settings, W09) fill the window, with no activity bar or side panel. They still get an activity bar item.

## Adding an activity

1. Write the activity in your feature folder, such as `src/features/chats/activity.tsx`:

   ```tsx
   import { createRoute, type AnyRoute } from "@tanstack/react-router";
   import { ChatsActivityIcon } from "@otterflo/ui/lib/activity-icons";
   import { defineActivity } from "@/shell/activity";

   export const chatsActivity = defineActivity({
     id: "chats",
     label: "Chats",
     icon: ChatsActivityIcon, // the left bar draws our own icons (docs/design.md, "Left-bar icons")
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

2. Put it in the `activities` list in `shell/registry.ts`. The list order is the activity bar order; `position: "bottom"` sends an item to the bottom (only Settings).

The shell gives each activity a pathless layout route tagged with its id, and makes your routes its children. That is how it knows which activity is open: no path matching. Every activity sits under the workspace's route, `/w/$workspace` (contracts/web-addresses.md), so `path: "/chats"` is `/w/{slug}/chats`, and the workspace in the URL is the one the page acts in.

### Links

Build every link with `lib/links.ts`, never as a fixed path: `navigate(at.chat(chat))`, `<Link {...at.settings("members")} />`, `urlIn(workspace.slug, at.file(node))` for a link people copy. A target is a route template (`/w/$workspace/chats/$chat`) and its params; the workspace comes from the current address. Items with a name (files, chats, tasks, projects, teams, data sources) have a readable part and their id (`launch-plan-4f0e…`): read the id with `idFromSlug`, never the name, and put an old name right with `useCanonicalAddress` (`lib/use-canonical-address.ts`). `src/__tests__/workspace-links.test.ts` fails on a fixed path. Activities start as placeholders in `src/features/placeholders/activities.tsx` until their screens are built (Routines replaced Monitors); replace an entry in the registry with your own activity, and delete its placeholder when nothing uses it.

### Opening things

An item opens in the activity the person is in when that activity can show it, otherwise in its own (contracts/web-addresses.md, "Where things open"): a task opened from a chat in Files opens its task page in Files, the same chip in Chats opens Tasks. Never open a task, file, design, folder, chat, routine or plugin with a fixed `at.task(...)` or `at.design(...)`: ask `useOpenItem()` (`shell/use-open-item.ts`), which reads the activity the tab shows from `CurrentActivityContext` and gives `open(item)`, `openNode(nodeId)`, `openRef(ref)` and `href(item)` for the link. Plain code takes `openingOf(from, item, { tree, chat })` and `openingHref` from `shell/open-item.ts`. A screen's own address (its canonical address, Copy link of what it shows) and explicit ways such as Open in Design stay direct.

### Side panels

The side panel is a 280px column (by default; people resize it) on the sidebar gray. Use the kit's sidebar parts so it matches the explorer (W04) and the tasks panel (W13):

```tsx
<SidebarHeader>
  <SidebarTitle>Chats {/* actions: ghost icon-sm buttons */}</SidebarTitle>
</SidebarHeader>
<SidebarContent>
  <SidebarGroup>…</SidebarGroup>
</SidebarContent>
```

⌘B, or clicking the open activity again, hides and shows the panel.

### Main views

- Fill the height: the main view is a flex column; use `flex-1 min-h-0` and scroll inside.
- For two panels side by side, use `SplitView` from `shell/split-view.tsx` (the primary view takes the rest; the secondary panel has a width the person drags, remembered per `storageKey`).
- Shortcuts on buttons need a scope. Wrap the view in `<ShortcutScope page>` if its buttons have page-wide keys (docs/design.md, "Keyboard shortcuts on buttons").

## Slots

Some screens show a part another feature owns. The registry's `slots` object holds them; the files workbench reads them with `useShellSlot`.

| Slot | Props | Default |
|---|---|---|
| `chatPanel` | `ChatPanelProps` (`shell/slots.ts`): `workspaceId`, `activeFile`, `openFile(nodeId)`, `chatId`, `setChatId(chatId)` | `EmptyChatPanel`, the board's empty chat column |

The chat column sits at the left of the files workbench (W04). `activeFile` is the file in view, to offer as context; `openFile` opens a file in the editor; `chatId` comes from the `?chat=` search param. To fill it, set `slots.chatPanel` to your component.

## Command palette

`commandSources` in the registry is what ⌘K searches. A source is `{ id, order, useGroups(query) }`, where `useGroups` is a hook returning `[{ heading, entries }]`. Files are `order` 10, so they come first; chats should be 20. Entries have a `label`, optional `highlight` ranges (use `rankByMatch` from `shell/commands.ts`), an `icon`, gray `meta`, and `run(event)`; `event.altKey` means "open to the side". Optional: `opens` (the item the row opens, `OpenItem`: the search preview shows it, and opening it keeps the query as a recent search), `description` (a second line), `keepOpen` (runs with the palette left open) and `passive` (never highlighted on its own).

Search is part of the palette since the Search page went (2026-12-08): the registry's `paletteSearch` (`features/search/palette.tsx`) adds the filter chips under the field (a kind and a teamspace), the results the API finds (they join the sources' groups by heading, so "Files" results land in Files; a row listed already keeps its place), Otterflo's answer above the rows, recent searches, and the preview of the highlighted row in a wide window. With a filter chip on, only search's rows show. `/w/{slug}/search?q=&kind=&team=` (`features/search/route.ts`) opens the palette over Home with those filled in.

## Statuses and the workspace menu

There's no status bar. `statusItems` in the registry lists the statuses in the footer row, left of help (at the bottom of the activity bar while the side panel is hidden, when the footer row is only the workspace's square). Each is a small icon with its words in the tooltip (`StatusIcon`, `shell/status-icon.tsx`), or nothing when it has nothing to say: sync shows nothing while every file is synced. The presence item shows everyone else in the workspace from the live view (`features/live`, `contracts/live.md`) as tiny faces and opens who's here; it renders nothing while you're alone or live is off. Agents at work are the activity bar's Running item.

`slots.workspaceMenuItems` adds a feature's own items to the workspace menu (the footer row's workspace button): Refresh files, Close all folders, Layout.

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

`src/shell/__tests__/registry.test.ts` checks the registry (unique ids and paths, Settings at the bottom) and that each activity's routes report the right open activity; `open-item.test.ts` and `open-routing.test.ts` check where each kind of item opens from each activity. Run `pnpm --filter @otterflo/web test` after editing the registry.
