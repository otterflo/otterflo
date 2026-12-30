# Design system

The product UI is built from [shadcn/ui](https://ui.shadcn.com) components (style `base-nova`, on Base UI) with the Otterflo theme. The components live in `packages/ui`; both the web app and the desktop app use them.

## Color

Every color has one job:

- **Navy, apricot in dark, is what to press and what is running** (`primary`): the one main button on a page, switches and checks, counts, what is picked among a few, and an agent at work.
- **Blue is a link or a piece of information** (`link`, `tint`): words that open something, a tag, a note, what an agent asks, where a drop would land.
- **Gray is what is selected** (`selected`): a row, a tab, a menu item. Its text keeps its color.
- **Green worked: added, merged, sent. Red is gone, late, full or failed.** (`tag-green`, `tag-red`) A meter keeps the main color until it is full.
- **Amber waits for the person reading** (`tag-amber`). Use it for nothing else: what waits for someone else is quiet. The one exception is the warning in a list of checks (a design's, a CAD model's, a circuit board's), where errors are red: there it has its icon and its word beside it.

All tokens are in `packages/ui/src/styles/globals.css`, with one value in light and one in dark. Each is a Tailwind color too: `bg-selected`, `text-link`, `border-line-raised`.

| Role | Token | Light | Dark |
|---|---|---|---|
| The page | `--background` | `#FFFFFF` | `#282828` |
| Side panels and the left menu | `--sidebar` | `#F8F8FA` | `#282828` |
| What is raised: cards, menus, dialogs, fields, the chat box | `--card`, `--popover`, `--field` | `#FFFFFF` | `#343434` |
| The edge of a card or a box | `--line-raised` | `#DCDEE5` | `#505050` |
| Lines, and the lines between rows | `--border`, `--line-subtle` | `#E5E6EB`, `#EEEFF2` | `#3D3D3D` |
| Text | `--foreground` | `#0E0F12` | `#F5F5F5` |
| Quiet text: metadata, hints, empty fields | `--muted-foreground` | `#555E6E` | `#B4B4B4` |
| The main color, and what is on it | `--primary`, `--primary-foreground` | `#16306F`, `#FFFFFF` | `#FFA574`, `#101F4C` |
| The main color, hovered or focused | `--primary-hover` | `#101F4C` | `#FFB48C` |
| Links, and "+ New" | `--link`, `--action` | `#1249C0`, `#1559E8` | `#AECBFF` |
| Blue information, and its text | `--tint`, `--tint-foreground` | `#DAE4FB`, `#1249C0` | `#27395F`, `#AECBFF` |
| Hover | `--accent` | `#EFF0F4` | `#363636` |
| Selected, and a selected row on a side panel | `--selected`, `--selected-row` | `#E9EAEE`, `#E4E5EA` | `#3B3B3B` |
| Quiet boxes, table heads, code | `--muted` | `#F6F7F9` | `#313131` |
| A person's message, the track of a segmented control | `--subtle` | `#F1F2F5` | `#3A3A3A` |
| The picked part of a segmented control, and focused | `--segment`, `--segment-hover` | `#FFFFFF`, `#E1E3E8` | `#555555`, `#656565` |
| Gray buttons | `--secondary` | `#F1F2F5` | `#484848` |
| Chips, and their text | `--chip`, `--chip-foreground` | `#F1F2F5`, `#555E6E` | `#484848`, `#D0D0D0` |
| A field's edge, and focused | `--input`, `--border-focus` | `#D5D8DF`, `#8A93A6` | `#505050`, white at 40% |
| Green tags | `--tag-green`, `--tag-green-foreground` | `#DCF1E3`, `#1B6B3A` | `#23402F`, `#93D8AE` |
| Red tags | `--tag-red`, `--tag-red-foreground` | `#FBE3E3`, `#A62B2B` | `#4A2A2A`, `#F4ABAB` |
| Amber tags | `--tag-amber`, `--tag-amber-foreground` | `#FCEBC8`, `#7A4B00` | `#4A3A1C`, `#F2CE85` |
| The Important callout | `--important` | `#6D28D9` | `#C4B5FD` |
| Changed code: added, removed, the line above a change | `--diff-added`, `--diff-removed`, `--diff-heading` | `#EAF7EE`, `#FDEEEE`, `#F1F4FB` | `#22372A`, `#402A2B`, `#2D3443` |
| Marks on a design: where a comment is pinned, and what an agent draws | `--design-mark` | `#1559E8` | `#1559E8` |
| The ground of the pages outside a workspace, from its top to its bottom (`bg-(image:--guest)`) | `--guest` | `#E6ECF6`, `#F3F6FB`, `#FBFCFE` | `#282828` |
| The edge of the sheet on those pages | `--guest-line` | `#D3DBE8` | `#4A4A4A` |

A tag's text color on a plain ground is `--success`, `--destructive` or `--warning`. The rest (`line-number`, `commands`, `face`, `meter-track`, `switch-off`, `send`, `send-empty`, `canvas`, `ask-edge`, `code-tabs`, `kbd`, `scrim`) say what they are for in the file.

- **Tokens only.** Write no hex value, no `white` or `black` and no `dark:` color in a component. What has colors of its own keeps them: people's designs, logos, file previews, highlighted code, boards and models on their canvas, people in the live view. The test named below lists those files, and fails on such a class in any other.
- **Nothing white on the main color.** It is 1.9:1 on dark's apricot. Use `text-primary-foreground`.
- **Hover is weaker than selected**, and a selected row under the keyboard is one step stronger (`selected-hover`, `selected-row-hover`). What wears `bg-selected` or `bg-selected-row` takes that step by itself.
- **Picked among a few**, such as a card or a plan, is `border-primary bg-primary/8` with a `text-primary` check, and `bg-primary/14` with the keyboard on it. A row of a list is gray.
- **What lies on the page has a line, and only what floats over it has a shadow.** A card, a field, the message box, a picture or a bar at the edge of a page is `bg-card` with one edge, `border-line-raised`, and no shadow. A menu, a panel over the page and a bar that comes up over a list have the same edge and `shadow-popover`; a window, a toast and a round button over a chat have a shadow that draws the line itself (`shadow-dialog`, `shadow-toast`, `shadow-floating`), never both. The picked one of a few has a line around it (`shadow-segment`). A box that only groups things lies flat: `bg-background`, with the same `border-line-raised`. The lines inside either are `border-border` or `border-line-subtle`. The test below fails on a shadow of a component's own.
- **What is off or not here yet is `faded`**, which starts quiet text from the text color, so it can still be read. Never an opacity on words, or a share of a text color (`text-muted-foreground/70`).
- **Contrast:** text is 4.5:1 or more on every ground it is used on, icons and marks 3:1 or more, in light and dark. `apps/web/src/__tests__/colors.test.ts` computes it, and fails when a name is missing from one of the two or a class asks for a name that isn't there.

### Agents

Agents take the main color (`--agent` is `--primary`). What an agent asks for, and what it may do only after asking, sits on the blue tint (`--agent-tint`) with its words in the link's blue (`--agent-foreground`).

- **The otter's face** (`OtterFace`) is the picture of Otterflo's own agent, wherever it speaks or acts. Another agent has its own logo where the app has one. Agents in general have one plain face, so nobody takes them for Otterflo (see "The otter").
- **Names stay in the text color.** "Claude Code for Alex Morgan" is ink; only dots, spinners and the sea carry the main color.
- **What changed last in a file** has a bar beside it (`ChangedBar`, 3px, the main color): in a page's left margin, 20px from the text and as high as the changed block, in a sheet beside the changed rows, in a text file beside the changed lines. Its tooltip says who and when. Nothing is tinted, no button stands in the text, and nothing waits for a yes: a change is there once it's made. The reader's own typing gets no bar, nor does a new file, a picture or a design (`useLastChange`, `features/changes`).
- **On a design**, agents' outlines, cursors and name flags are `--design-mark`: the same blue in light and dark, because the ground is the design's. What the person picks there is `--primary`, so the two are never taken for each other (see "Designs").
- **In the live view**, the ring around an agent's picture, its cursor and its flag take the main color (see "Live view colors").

### Dark mode

One gray for the whole window, the left menu and the side panel included. What is raised is lighter. Every color keeps its job; the values are in the table above.

- **Lines and fills move up with what is raised.** On `bg-card`, `bg-popover` and `bg-field`, one rule in `globals.css` makes `--border`, `--muted`, `--accent`, `--selected` and the shades around them a step lighter. So a row or a table wears the same classes on the page, in a menu and in a dialog. A picked card stays a card: it takes the gray as its own color (`bg-card [--card:var(--selected)]`), because the page's gray is hardly lighter than the cards around it in dark.
- **A color made for white**, such as a person's or a lookup category's, goes through `pageInk` (`apps/web/src/lib/page-ink.ts`) where the app draws it on its own surfaces. It is lighter in dark.
- **On a canvas**, read a token with `getComputedStyle` from the element that is drawn on, and read it again when the theme changes.
- **`.light` and `.dark`** set every token for what is inside them. The development pages show both side by side that way.

A person picks Light, Dark or Same as my computer in Settings › Look, switches in the workspace menu, or with "Switch to dark mode" in the command palette. The choice is per device. With a contrast theme of Windows on, the app takes that theme's light or dark instead (`lib/theme/contrast-mode.ts`): icons and pictures keep the app's colors there, and light mode's can't be seen on the system's black.

### Callouts

Document callouts (GitHub alerts) are a light fill of their own color, with no rule at the side. Label and icon take the color; the text stays ink.

| Callout | Color | Fill, light | Fill, dark |
|---|---|---|---|
| Note | `--tint-foreground` | `#DAE4FB` | `#27395F` |
| Tip | `--success` | `#DCF1E3` | `#23402F` |
| Important | `--important` | `#EEE9FB` | `#302D3C` |
| Warning | `--warning` | `#FCEBC8` | `#4A3A1C` |
| Caution | `--destructive` | `#FBE3E3` | `#4A2A2A` |

The fills are `--callout-note`, `--callout-tip`, `--callout-important`, `--callout-warning` and `--callout-caution`. Each label is 4.5:1 or more on its fill.

### Live view colors

People editing together each get one of eight colors, by the index the storage service hands out (contracts/live.md, "Colors"): Cocoa `#6F4E37`, Teal `#0F766E`, Plum `#86198F`, Olive `#3F6212`, Sky `#075985`, Berry `#9D174D`, Navy `#1E3A8A`, Cyan `#0E7490`. All pass 4.5:1 under white text. Agents take the main color, never one of the eight; in light that is close to Navy, so an agent's face and name say who it is.

### The halftone sea

The halftone sea (`HalftoneSea` in `packages/ui`) is Otterflo's mark for "an agent is working", here, now, and it means nothing else:

- One meaning only: never a texture, a divider, a background or a loader for data.
- Small and contained, never behind text: `glyph` (16×12) in an icon's slot, `row` (22×12) beside 13px text and in the workspace row, `header` (34×18) in a header, `frame` (64×28, or as large as the tile) where an agent draws the first artboard of a design.
- The main color while working (`--sea`). Flat and gray when done. What the agent is doing stands beside it in quiet text; the agent's name, or the name of the work, is ink. A few screens still write it in the link's blue, and `RunRow` in ink: they move over as they are redrawn.
- A run at work with nothing more exact to say shows its otter word instead of "Working" ("Paddling", "Paddling for 42s · $0.04"): one of 32, picked from the run's id, so everyone watching sees the same word (`apps/web/src/features/chats/working-words.ts`). Labels that say more stay: "Thinking", a step's name, "Waiting for you", "Worked for 1m 12s". Screen readers hear "Working".
- A run waiting for the person keeps its sea, and its words turn amber (the warning color). In the workspace row the number beside the sea is amber then.
- A run waiting for somebody else lies still and gray, and says for whom ("Waiting for Sam"). So does one that hasn't had its turn, and a lead whose agents have all ended. The sea in the workspace row lies still when every run does (`isStill`, `features/runs/running.ts`).
- The tide rises with progress only where the steps are known.
- Under reduced motion it is one still frame; the words carry the state.
- The smallest are `WorkingDots`: `dots` (14×12) at the end of a row and `dots-lg` (20×17) beside a title. A sea that is part air has too few dots at that size, so these two fill nearly to the top.

Loading data, saving and uploads keep the plain spinner (`Spinner variant="current"`). On a design, layers an agent writes show as a dot screen in `--design-mark`, then resolve through a growing dot mask (render-time only; exports and Present never show it).

### Team colors

The API keeps one of six colors with a team folder: `indigo`, `violet`, `magenta`, `red`, `orange` or `saffron`. The folder's look goes by what the team is, so its color decides only for a team the API has no icon for (see "Colorful icons"). A workspace with no logo and no color of its own shows its first letter in white on `--team-indigo`.

### File icons

`fileIconKind` finds a file's kind from its name, compound extension and media type, and `FILE_DRAWINGS` gives each kind its colorful icon (see "Colorful icons"). Kinds that people tell apart by name share one: a page and a Word file, a photo and a vector drawing. Unknown formats get the gray page.

`NodeIcon` puts what something is in Otterflo, such as a project, a design or a skill, before the type of its file. Known task statuses and user-selected icons still take priority. File previews and editing use a separate classifier.

### Projects and connected items

Use the coral folder with a check mark for a project across Files, Tasks and chat unless the project has a custom icon. A repository is the gray folder with a branch. In Plugins, use the provider logo for discovery, the category when the logo is unavailable and the colorful plug for unknown and custom plugins.

A database is the blue cylinder, whether it is connected or a saved file. Use the table, view, materialized view and foreign table marks when the relation type is available. Fall back to a table when it is missing. Show access, sync state and connection health separately so the same object stays recognizable.

### Item icons

Any file, folder, project, task, design or Team Folder can carry its own icon in place of its type icon (contracts: icons and design links). One picker sets it, with the tabs **Emoji**, **Icons** and **Upload**, and **Remove** at the right; it is 320 px wide, with 34 px cells and 20 px glyphs.

- **Icons** offers 136 standalone marks on Team Folders, subfolders and projects, and 36 outline icons for other items. Both sets use eight icon colors. Navy draws as the foreground, so it reads on the dark ground too.
- **Upload** takes a PNG, JPG or GIF up to 5 MB and crops it to a centered square in the browser (at most 256 px). A GIF that is already square keeps moving. Never SVG.
- **Where it shows:** tree rows, Favorites, tabs, breadcrumbs, search results, Files Home cards and page headers (large, with **Change icon** on hover). In task lists and boards the status circle stays first and the icon follows it.
- **Size:** a picked icon, emoji or picture is as large as the colorful icons around it, so in a row it reaches a little past its slot, as they do. `IconGlyph` works that out from the slot.
- **Team Folders** show the icon of what the team is. A chosen emoji, image or icon replaces it. The same picker is available on subfolders.
- Draw every item's mark with `ItemIcon` (`features/icons`), passing the type icon as its fallback; Team Folders with `TeamFolderSquare`. Agents never set an icon.

| Key | Color |
|---|---|
| `navy` | The theme foreground |
| `blue` | `#1559E8` |
| `teal` | `#0F766E` |
| `red` | `#E5484D` |
| `orange` | `#F76B15` |
| `pink` | `#E93D82` |
| `amber` | `#D99A1E` |
| `gray` | `#8A93A6` |

## The otter

The logo is an otter floating on its back, and the agent's picture is the same otter's face. Both have navy fur in light, cream fur in dark and apricot water in both, and they switch by themselves. They live in `@otterflo/ui`. In the app, draw the otter only with these, and never in another color.

| Drawing | What it is | Where |
|---|---|---|
| `OtterLogo` | The logo alone | 30px at the top of the left menu. 44px over a heading, in a tab that only says that something is done |
| `OtterLockup` | The logo beside the word Otterflo | Over the sheet of the pages outside a workspace, 36px high. The word is outlines, never typed, and its O is two thirds of the height |
| `OtterAppIcon` | The logo on a light tile, `#FFEDE2`, the same in light and in dark. A navy one sank into a dark Dock | Otterflo as an app, beside another app, a computer or a person: the desktop app's pages and the page where another app asks for permission. 15 to 64px. A browser's tab and a phone's home screen show the same |
| `OtterFace` | The otter's face in a circle, like a person's picture | Otterflo's own agent, wherever it speaks or acts: messages, runs, activity, presence, the inbox and approvals. 16 to 20px in a row, 28px beside a message |

- **Two drawings of the logo.** From 40px it has a smile. Below that the smile would blur, so a second drawing has none and a larger eye. `OtterLogo` picks one by its size, and so does `OtterAppIcon`, whose otter is three quarters of its tile, from 48px.
- **No scenes.** The otter is Otterflo's logo and the face of its agent, and the sea is what an agent at work looks like. It is on no other page: people sign in to a place for work, and a picture of otters there says something else. An empty page, the Inbox and a page that isn't there included, has a small drawing of what it is for. All of them are in `apps/web/src/features/empty/pictures.tsx`, for the `picture` of an `EmptyState`.
- **A page that isn't there** is `MissingPage` (`apps/web/src/features/empty`), whatever it was: a file, a task, a design or an address nobody knows. It says the same when something was deleted and when someone may not open it, because other words would give away that it exists.
- **Other agents** never get the otter. `AgentLogo` (`apps/web/src/lib/agents`) draws any agent: Otterflo's face, another agent's own logo, or the plain face when there is no logo here. `AgentAvatar` in `@otterflo/ui` knows no logos, and draws the plain face for every agent but Otterflo's. With `muted` it is gray, for a run that stopped.

Every picture of the app's icon is made from two files, `docs/brand/otterflo-icon.svg` and `apps/web/public/favicon.svg`, the same shapes as `OtterAppIcon`'s. After a change to one, `node apps/desktop/scripts/icons.mjs` draws them all again.

| Where | Drawing |
|---|---|
| A browser's tab | The small drawing, to the edge of the picture |
| A phone's home screen | The large one on a full square, 180px: the phone rounds its corners |
| The desktop app: Dock, taskbar, Finder, installers | The tile with a tenth clear on every side, as Apple's grid asks. One that fills the picture is a fifth larger than its neighbors. The small drawing below 48px |
| The Mac's menu bar | One color, so that the system can tint it: the logo's own shapes filled, 18pt high in 20 × 18pt, with the eye cut out. Below 40px the logo has no smile, so this one has none either |

## Pages outside a workspace

Signing in, an invitation, a new company, choosing a workspace, asking to join one, another app that asks for permission: they are one page, `GuestFrame` (`apps/web/src/features/auth/guest-frame.tsx`). It is as plain as a page can be: a quiet ground, the logo in the middle, one sheet under it with all there is to read and to do, and at most one line under the sheet.

- **The sheet** (`SHEET`) is a card with a thin line and no shadow. It is 416px wide for signing in and an invitation, 440 to 520 where there is more to read, 720 and 900 for a new company. Its corners are 16px, its fields and buttons 40px high, 44 on a phone, and it has one filled button.
- **The title is in the sheet:** 24px, in the middle, with at most one line under it. A page gives both to `GuestFrame`, and its sheet begins with `<SheetHead />`. Where the sheet has a heading of its own ("Sign in to Otterflo on Alex's Mac?"), the page has none.
- **One thing at a time.** The code from an email has a page of its own, "Check your inbox", with the way back to another address under it.
- **Google and Microsoft** are side by side, with their names alone. Where a server has only one of them it says "Continue with Google".
- **In the middle of the window,** the logo and the sheet together. The two wide sheets of a new company grow while somebody fills them in, so they begin at one place near the top. On a phone every sheet does.
- **While it loads** there is nothing but the ground. The logo comes after 0.4 seconds, so that it doesn't jump when the sheet is there at once.
- **Who is signed in** is a face at the top right, with a menu to use another account.
- **A new company is two of these pages** (`apps/web/src/features/onboarding`): its website, 720px, and its folders and people, 900px. Each has two short bars at its foot for where one is, and one **Continue**. What was found on the website is changed in place, not in a form.
- **Its colors and its logo keep their own colors.** A color that the page would swallow gets an edge, and a logo stands on the ground it was made for: its own, white, or the company's color.

## Type

| Font | Use |
|---|---|
| Inter, with its optical sizes | All UI text. Weights 400, 500, 600 and 700. Large titles are cut closer than small text by themselves |
| Menlo, Consolas, Droid Sans Mono | Code only (`font-mono`): the fonts VS Code uses, each system's own |

Inter is the font of the interface: every word in the app, paths, names, keys and inline code included. No serif, no display face, no shipped monospace. Where characters must line up (code blocks, the code and text editors, the terminal, diffs and commands to copy) the text uses the font VS Code uses on that system (`font-mono`, chosen 2026-12-18): Menlo on the Mac, Consolas on Windows, Droid Sans Mono on Linux, then the system's monospace. Never anywhere else. Code where it is read as code (editors, viewers, diffs, logs, code blocks and the terminal) uses VS Code's default size too: 12px on 18px lines on the Mac, 14px on 19px elsewhere (`text-code`, from `data-platform` on the page). It keeps the system's own text smoothing and shows no ligatures, so code reads crisp and exactly as typed.

Labels are sentence case in Inter. No uppercase, letter-spaced or monospace labels.

Selection never changes weight. A selected row, tab, menu item or activity shows it with the gray behind it, or a check; its text keeps the color and the weight it has when not selected, so nothing shifts when the selection moves.

## Sizes and density

Documents read at the side panel's scale, 14px, with a little more line (22px) than lists. A chat reads a step larger, 15/24, with 12px between paragraphs. Its messages stand 16px apart, 32px where an answer has its buttons under it. The transcript and the message box share a maximum width of 720px.

### Web and desktop

| Role | Size |
|---|---|
| Side panel, tabs, menus, list and table rows, settings | 14/20 (`text-sm`) |
| Chat messages, a person's and an agent's (`ChatMarkdown`) | 15/24, 12px between paragraphs; inside a card 14/20 |
| Document text | 14/22 (`text-reading`) |
| The words in the message box | 16/24 (`text-md`) where it is wide, 15/22 in a column |
| The reader's own message in a chat | At the right, on `--subtle` with no border, radius 14px, 14px × 9px padding, at most 498px wide (85% in a narrow pane) |
| Somebody else's message | No bubble: their face at 28px, name and time, then their words |
| What an agent made or changed (`ChangeCard`) | A `ThingCard` under its answer, 46px high, 8px apart |
| Page titles (`PageTitle`) | 26/32, semibold, −0.02em; the names of a page's parts (`SectionTitle`) 16/22 semibold |
| Secondary text and metadata | 13px, line height 18px (`text-xs`) |
| Tags (`Tag`) | 12px medium, 20px high; in a row of a side panel 10px, 14px high |
| Tiny badges and counts, key chips | 11px, line height 14px (`text-2xs`) |
| Names in the left menu | 11/14 medium (`text-2xs`) |
| Panel and section titles | 14px semibold |
| Window titles (dialogs) | 18/26 semibold |
| The question on a page outside a workspace | 40/48 semibold, −0.02em; 30/36 on a phone. A heading in its sheet 20/26 semibold |
| Document headings in previews | H1 16px, H2 and H3 14px semibold |
| Documents in the page editor | See "Documents" |

| Control | Height | Label | Radius |
|---|---|---|---|
| Button, a page's own actions and the end of a window (`page`) | 36px, and 40px in the sheet of a page outside a workspace | 14px medium, 16px side padding | 9px |
| Button, default | 28px | 13px medium, 12px side padding | 8px |
| Button, small | 24px | 13px medium, 8px side padding | 6px |
| Button, large (beside a form's field) | 32px | 14px medium, 12px side padding | 10px |
| Icon button | 28px (16px icon), small 24px (14px icon) | | 8px, small 6px |
| Choice button | 28px, beside a form's field 32px | 14px medium, 10px side padding | 7px |
| Segmented control, and segmented tabs | 30px, and 28px | 13px | 8px |
| Switch | 22px (38px wide), small 18px (32px wide) | | |
| Input and select in the app | 28px | 14px | 8px |
| Input in forms (settings) | 32px | 14px | 10px |
| Input in the sheet of a page outside a workspace | 40px, 44px on a phone | 14px, 16px on a phone | 10px |
| Side panel row | 28px, 44px on touch devices. With a second line 48px | 14px | 8px |
| Tree row: files, folders, favorites | 28px, 44px on touch devices | 14px | 9px |
| Task row and disclosure header | 48px and 36px | 14px | |
| Menu and select item | 30px | 14px | 6px |
| Side panel, its line included | 270px wide by default (people resize it, 200–480) | | |
| Table and list row | 34–36px | 14px | |
| Page header (`PageHeader`) | 48px, 40px in the Mac app (`--top-row`) | 14px | |
| Side panel header | As high as the page header, with no line of its own | 14px semibold | |
| Top row of a chat (there's no title bar) | As high as the page header | 14px medium | |
| The chat beside a page, its line included | 400px wide by default (people resize it, 320–720) | | |
| Tab bar (tabs 42px, 6px below its top, side by side with no gap, rounded tops 8; the first tab starts at the pane's left edge, its left hairline on the pane's divider, or after the reopen button; the open tab a card in the content's color with a hairline on its top and sides) | 48px | | 8px top |
| Left menu | 70px wide with its line; sections 58 × 60px, 10px apart, 6px from the menu's edges on every side, a 28px icon over the name | 11px medium | 12px |
| Workspace row, across the left menu and the side panel (there's no status bar) | 41px with the line above it | 14px medium | 8px |
| Workspace menu, and help | 272px wide | 14px | 14px, 10px |
| More detail, on top of the workspace menu | 54px | 14px medium over 12px | 6px |

### The frame

Around every page stand the left menu, the open section's side panel, and the workspace row under both. There's no title bar and no status bar: the top row of each part is the window's top. In development builds `/dev/frame` shows them in every state.

- **The left menu** has every section in one order that never changes: Home, Inbox, Chats, Tasks, Designs, Code and Apps at the top, Routines, History and Plugins at the bottom. Each is its colorful icon over its name. The open one lies on the selection's gray, and its name keeps its weight. How many wait stands on a section's icon in the main color, 14px high with radius 5, and says "99+" over 99.
- **It fits a low window by itself.** First the gaps shrink from 10px to 2, then the sections from 60px to 40 with their names kept, and only then does the top group scroll, with a line at the edge where it hides some. The open section stays in view, also when a status above the workspace's picture takes some of the room.
- **A person can take Tasks, Designs and Code out of their own menu,** on Apps. The icon goes at once and the others close up. While such a section is open, Apps is the one with the selection's gray.
- **A click on the open section** hides or shows its side panel. On Home with a file or a chat open, it goes to Home's own page first.
- **The workspace row** has the workspace's picture and name, which open its menu, then only what has something to say: files that didn't sync, who else is here, agents at work. Help is always last. With the side panel hidden, or in a section without one, the picture stays in the 70px column and the rest stacks above it. A long name is cut and never makes the column wider.
- **Agents at work** is a small button: the halftone sea and how many work, in amber when one waits for the person reading. With none at work it isn't there.
- **"More detail"** is on top of the workspace menu and in Settings › Look, a switch for the person and not for the workspace. The menu stays open while it's flipped.
- **A side panel's header** has the button that hides the panel, the section's name, what the section puts there, and search. Its ··· shows while the pointer or the keyboard is in the header, while its menu is open, and always on a touch screen.
- **Nothing moves.** The panel's button stands 8px into the header, and a hidden panel's button stands at that same spot in the top row of the page beside the menu (`LeadingPanelToggle`: page headers, tab bars, the chat header, and a row of its own on pages with no header). The top row of the left menu holds the logo, or in the Mac app the window's three buttons with nothing drawn under them.
- **In the Mac app one line runs under the top rows,** across the whole window (`WindowRows` in `apps/web/src/shell/window-chrome.tsx`), and the left menu's own edge starts below it. So no line stands beside the window's three buttons, whether the side panel is open or hidden. A browser has no such line.
- **The top row's height has one source,** `--top-row`: 48px, and in the Mac app what the app says (`topRow` in its bridge), because its three buttons stand in the middle of that row. Never write the number in a component.
- **In the desktop app the first rows move the window:** the first row of the left menu, the side panel's header and the page's top row. The workspace row doesn't.

### A chat beside a page

One chat stands beside the page, in every section, and stays there as the person moves: the same chat with its words and its place, never drawn again. Its column is as high as the window, at the left of the page, or at its right for someone who swapped the sides, with a hairline between them.

- **The chat's top row** has the chat's name, which opens its menu (the chats before it, and everything a person can do with this one), the faces of the other people in it and the agent's, **+** for a new chat, and × to close it. The person's own face isn't there: they know they're in it.
- **The page's top row** ends with × while a chat stands beside it, and with a **Chat** button while none does. Each × is there only while there are both. `PageTop` (`apps/web/src/shell/page-top.tsx`) is `PageHeader` with all of that in it, and what the frame needs: use it for a page's top row. A page without a top row of its own gets a bare one from the frame.
- **Who gives way.** The page keeps at least 420px. As the window gets narrower the chat shrinks first, down to 320, then the side panel steps aside for as long as the chat is there, and ⌘B lays it over the page, with the keyboard in it, until they pick something, go elsewhere by click or Tab, or press Esc. Under 750px one shows at a time, the chat over the page. A person who dragged the line themselves can leave the page 360. Nothing they chose changes by that: with the room back, it is as it was.
- **The keyboard is never nowhere.** A chat that closes with the keyboard in it gives it back to where it was on the page, and a page that makes room for the chat gives it to the chat's message box.
- **So every page works at 490px.** That is what it has in a 960px window with a chat.
- **"About"** in the message box says what the next message is about, with the thing's own icon: the file, the task, the design on the page, or the part of it the person pointed at. A part has words and no icon. × takes it out.
- **Something else can have the chat's place for a moment,** such as the history of the thing on the page. It has a top row with its name and a ×, which gives the place back. The chat waits behind it, with its words.
- **An empty page** has one line to ask in, not two: no chat comes beside it by itself.
- **A chat alone** is centered and at most 720px wide.

### Mobile (iOS)

| Role | Size |
|---|---|
| Large title | 28px bold |
| Navigation title | 16px semibold |
| Body | 15px, line height 20px |
| Secondary | 13px, line height 18px |
| Caption | 12px |
| List row | about 48px (52px with two lines) |
| Primary button | 44px tall, 15px semibold label, 10px radius |
| Inline button | 32–36px visual, with a 44px tap area |
| Tab bar | 22px icons, 10px labels |

Spacing between groups stays generous: tighter controls should turn into breathing room, not more content.

## Keyboard shortcuts on buttons

On web and desktop, action buttons show their shortcut as a key chip inside the button. Mobile doesn't.

| Action | Mac | Windows and Linux |
|---|---|---|
| Main action: Allow once, Create, Save, Share, Invite, Start, Go, Continue | ⌘↵ | Ctrl ↵ |
| Cancel, close, dismiss | Esc | Esc |
| Deny, reject, discard, Go back to this version | ⌘⌫ | Ctrl ⌫ |
| Always allow (deliberately harder to press) | ⌥⌘↵ | Ctrl Alt ↵ |
| Send a message | ↵ or ⌘↵ (⇧↵ adds a line) | ↵ or Ctrl ↵ |
| Stop a running agent | ⌘. | Ctrl . |
| Command palette (search) | ⌘K | Ctrl K |
| Search, with the preview on | ⌘⇧F | Ctrl Shift F |
| Ask (in the palette) | ⇧↵ | Shift ↵ |

- Shortcuts act on whatever has focus: an open dialog first, then the focused card, bar or form. So ⌘↵ in an approval card and ⌘↵ in a dialog never collide.
- In a chat, an empty message box passes ⌘↵, ⌥⌘↵ and ⌘⌫ on to the card that waits. With a message in it, or on its way, none of them answers a card: ⌘↵ sends the message. A card for something that goes out through an app (an email, a post) takes its keys only inside the card, and while its text is edited ⌘⌫ deletes text and never says Not now.
- A key that wasn't pressed for the card answers nothing: one held down, one an input method took, one from another field, a dialog, a menu or a link, and one within a second of a card showing up or being answered, or of a message leaving the box.
- A click in a chat, a task or a lead's group in the Inbox answers the card it was meant for. The second half of a double click answers nothing, since its first half may have put another card there, and a card for something that goes out through an app takes no click within a second of a card showing up or being answered.
- In the Inbox the next row opens by itself once one is answered. Its buttons and their keys answer it after a second, so a double click, or ⌘↵ pressed twice, never answers a row nobody has read. A row picked with J, K or a click answers at once, unless its yes goes out through an app: that takes the second too. A card that its agent changed while it was open is a new one nobody picked.
- Shortcuts never bind page-wide implicitly. A button's shortcut works only inside a scope: dialogs, alert dialogs, sheets and cards are scopes, and any other panel, bar or form opts in with `ShortcutScope`. A page opts in by wrapping its main content in `<ShortcutScope page>`, which also takes keys while nothing has focus. Use one page scope per page. A key presses only what a click could: nothing on a page that lies under the chat in a narrow window (`inert`).
- Cancel in an alert dialog shows Esc on its chip by default.
- The chip sits after the label with a 6px gap. It is 16px tall in 28px buttons and 14px in 24px buttons, with 4px side padding, 4px radius and Inter 11px medium.
- On filled buttons the chip takes the button's own text color, at 18% behind it. On outline, secondary, ghost and soft destructive buttons it is `--kbd` with `--kbd-foreground`.
- A card in a chat works from 320px: buttons go under each other, and nothing it asks is cut without saying so.
- Mac shows symbols with no plus signs (`⌘↵`). Windows and Linux show `Ctrl ↵`. Esc is written as "Esc".

## Components and icons

- Use a shadcn component wherever one fits. Customize with variants, CSS variables and `className`, not one-off components.
- Things have colorful icons (see "Colorful icons"). Actions and states have thin [Hugeicons](https://hugeicons.com) (`@hugeicons/react` with `@hugeicons/core-free-icons`), never Lucide. Add `aria-hidden` to decorative icons.
- Ghost icon buttons (panel toolbars) use muted gray icons that turn ink on hover, on keyboard focus, and while open or pressed. A pressed ghost button is as gray as what is selected, so it doesn't look only hovered.
- Show Otterflo's own agent with the otter's face. Keep third-party agent logos distinct.
- An app's logo is a tile everywhere (`ProviderTile`): its mark in white on its brand's color, dark on a light one. In dark, from 24px, a tile that is nearly black itself has a thin edge. An app whose mark may not be drawn has its first letter on gray, one without a logo its category, and a custom plugin the colorful plug.

Base UI differs from the Radix-era shadcn:
- Links styled as buttons: put `cn(buttonVariants({ variant, size }))` on the link. Always wrap `buttonVariants` in `cn()`.
- There is no `asChild`; use `render={<Component />}`.
- Menu items use `onClick`. `DropdownMenuLabel` must sit inside a `DropdownMenuGroup`.
- `AlertDialogAction` does not close the dialog; close it from state.

### Colorful icons

Things have colorful icons: files, folders, team folders, projects, designs, plugins, computers and the places in the left menu. Actions and states stay thin Hugeicons: add, search, close, move, sort, chevrons and checks. In a menu of actions every item keeps its thin icon.

`ColorIcon` in `@otterflo/ui` draws one of the 72 by name and switches between light and dark by itself: `<ColorIcon name="folder" size={16} />`. It takes no color from the text around it.

| Slot | Whole drawing | Where |
|---|---|---|
| 28px | 37px | The left menu |
| 16px | 27px | Rows |
| 14px | 20px | The line under a title on Home |
| 11px | 16px | The second line of a chat's row |

- **The slot** comes from `size` or from a size class (`size-3.5`). A parent's CSS can't resize the icon. `crop` is how many of the drawing's 32 units fill the slot, for a place that needs another size in the same slot.
- **Never clip it.** In a 16px slot an icon reaches up to 2.3px past the edge, on purpose, and so does an icon someone picked. Nothing right around it may cut that off, so no `overflow-hidden` or `truncate` on its slot.
- **Its name stands beside it,** so it is decorative. Give it a `label` only when no words there say the same.
- **Don't name an icon for a file, a folder or a team folder.** `FileIcon`, `NodeIcon`, `TeamFolderSquare` and the other shared marks do, and `ItemIcon` puts someone's own icon, emoji or picture first. A list or a picker of folders takes `FolderMark`, which does all of it. A new kind of file or a new role needs an entry in `features/icons/drawings.ts`, or the type check fails. `menuIcon` there has the left menu's.
- **A list or a prop with both kinds** takes an `AnyIconValue`, the name of a colorful icon or a Hugeicon, and `AnyIcon` draws it (`features/icons`).
- **Team folders.** `teamLook(team)` gives a team folder's icon, and the faint color of a box for its rows and of a selected row in it. `teamVars` hands the two colors to CSS as `--team-box` and `--team-selected`. They go by what the team is (its stored icon), then by its stored color. A picked icon wins and gives the box its color. Quiet text is 4.5:1 or more on every box and selected row, and a team's own icon 3:1 or more. A test computes both.
- **Contrast.** The strongest color of each drawing is 3:1 or more on white, on the dark ground and on a selected row of the side panel. Three amber ones are paler in light: the star and the sun everywhere, the presentation on a selected row. A test keeps it at those three.
- **A new drawing** goes into `packages/ui/src/lib/color-icons.ts` as shapes on a grid of 32, with a color for light and one for dark. Every page loads that file, so keep it simple.

`/dev/icons` shows every icon, the otter, agents, team folders, files and picked icons, light beside dark, in development builds.

### The command palette (search)

Search has no page: it is the ⌘K palette (`shell/command-palette.tsx`, `features/search/palette.tsx`), on every screen.

- **Two sizes.** 640 wide and as tall as its rows, to 640. Large while an answer or a preview shows: up to 1000×720, the rows in a 46% column (360 to 480) and the preview filling the rest. Both start at the same height, so the field stays where it is while someone types. The preview needs a window 960 wide; narrower, an answer still takes the large size without it.
- **The field** is a row of 56 with 17px words. Under it, in one row of 28px buttons: Everything, Files, Chats and Tasks, and at the right the team folder menu. The one that's on has the ground of a selected row, never another weight.
- **Rows** are 36 high and say what the thing's row in a list says: its colorful icon, its name with the matched part in semibold, a tag, then at the right its team folder with its icon and the time it last changed, or the dots while an agent works on it. An action has a thin icon and none of these. In a narrow list the folder is only its icon. A result that matched inside adds a gray line with the matched words in the text color.
- **The first row asks Otterflo** ("Ask Otterflo about …", ⇧↵), a step higher. It takes ↵ only when the words read like a question. An offer to ask comes after what was found in its group. Nothing is highlighted while the only rows are offers and search hasn't answered, so a fast ↵ never starts a chat.
- **The foot** has the keys, and in a wide window the preview's button (the right-panel glyph) at its end.
- **The answer** is a card above the rows: Otterflo with the otter face, the moving dots while it works, a small gray number wherever it cites a source, the cited sources as chips under it, and Ask a follow-up.
- **When search can't be reached** a line under the rows says so, with Try again. Names are found all the same.

The parts are `Command…` in `@otterflo/ui`. In a popover (the model menu, a task's design) the same parts are small: rows of 32, without a foot. What a row says comes from `features/search/row-facts.ts`, for every kind of thing in one place.

## Shared parts

Every page is put together from the same parts, so a row, a status or a title looks and works the same wherever you meet it. Before you draw one, look here. They live in `packages/ui/src/components` and know nothing about the app: they take plain data and callbacks, and the feature that uses one gives it what it knows. In development builds `/dev/parts` shows each of them in every state, light beside dark, and starts with a whole page made of them.

| For | Use |
|---|---|
| A row in a side panel, and the name of its section | `PanelRow`, `PanelHeading`; "+ New …" on top is `PanelNew` |
| A chat, a card in the Inbox or a routine in a side panel, with a second line under its title | `PanelItem`. Its title starts under the section's name, and only a list whose rows all have a face, such as the Inbox, starts them behind it. A list of chats is `ChatRows` in the web app (`features/side-panel`) |
| A team folder in a side panel, as a tree or as a filter | `TeamBox` with `TeamBoxHead` and `TeamBoxRow`; the first files of an empty one go on `DropRow`. In the web app `TeamFolders` draws a panel's team folders in them, and `useTeamFilter` keeps the chosen one in the address (`features/side-panel`) |
| What is out of the way until someone wants it: the backlog, what is done, details | `FoldRow` |
| The row on top of a page: where you are, when it last changed, ··· and × | `PageHeader` with `Crumbs`, `HeaderTime` and `HeaderButton`. A place with a `menu` opens what else could stand there, such as the other accounts of an app |
| What scrolls under that row, with the space at its sides | `PageBody`: a column of 760 for one thing, the whole width for a list |
| The start of a page about one thing that has a picture of its own: an app's account, a database, a runner | `ThingHead` |
| The names on a page, and the quiet facts under one | `PageTitle`, `SectionTitle`, `DetailLine` |
| A thing in a list on a page that leads somewhere: what changed, a run, a project | `ListRow` |
| One that opens in place: a changed file, a version | `OpenRow` |
| How something went: checks, a routine's result, a reviewer. A line about a thing, such as comments or the task it came from, has its `icon` in the mark and may lead to it (`render`, `onClick`) | `StateLine` |
| What an agent did, step by step | `Steps` |
| Names and values: what an agent wants to do, the details of a routine | `FactList` |
| What is known of a thing, in one line under its title: its state, who has it, when it is due | `Fact`, the trigger of the menu that changes it; `still` for someone who can only read |
| The state something is in | `Tag`; for a change, `changeTags` in the web app picks them and `ChangeTags` draws them (`features/changes`) |
| An agent at work | `WorkingDots` |
| What changed last | `ChangedBar`, beside it |
| What a change looks like: its words, lines, rows, files, or two pictures of it | `ChangePicture`, which draws at most five of them and counts the rest |
| A file, a design or a task named in a chat | `ThingCard`; what someone can do about it is its `menu` |
| One of several things you act on | `Card` |
| What belongs together on a page | `SoftPanel` |
| Pointing at a thing to say what you want done with it | `Pointable`, and `AskHere` at that place |
| Pointing at a thing whose click opens it: a card, a tile, a row | `AskButton`, on hover and on keyboard focus. A row has it as `onAsk` |
| Two to four ways to see one thing | `Segmented`; for parts of a page with content of their own, `Tabs` |
| What is chosen, with the rest in a menu | `ChoiceButton`, as the menu's trigger |
| What agents may do with a thing | `RulePicker` in a `RuleRow`, in a `Card` of them |
| A question an agent has, at the place on a page it is about | `QuestionChip` |
| A person, or an agent | `Face`; Otterflo's alone, in a picture or at another size, is `OtterFace` |
| Picking one of them: who does a task, who checks it, whose tasks a page shows | `PersonMenu`, in the web app (`features/people`) because it knows the workspace's people: you, everyone else by name, agents, no one. The button that opens it is the page's |
| A few first things to ask for, each with a picture of what comes out | `StartCard`, side by side. Choosing one puts its words in the message box and sends nothing |
| A short list to finish, such as what is left to set up | `SetupRow` |
| Many things to add or to look into: apps to connect, groups of lookups, skills | `ConnectCard` in `ConnectCards`: three, two or one in a row, by the room the page has. At its right it says what is true of it, or has one small button |
| A page with nothing on it (one that still loads shows nothing at all) | `EmptyState`. On a page that an agent can fill its `ask` is `AskFirst`, in the web app (`features/empty`): the line to ask in starts a new chat beside the page |
| Where a conversation or a list goes on to the next day | `DayLine` |

- **A row is one link or one button.** It lies over the whole row, so ⌘-click and a middle click open a new tab from anywhere on it. What else the row holds (a chevron, a switch, ···) lies beside that link and works by itself. Whatever leads somewhere takes `render={<Link to="…" />}`, as Base UI's parts do. A row with `open` has a chevron: beside a link only the chevron opens it, without one the whole row does. A section's name with `open` folds its section. With `onKeyDown={moveRowFocus}` on the panel (`lib/row-focus`), the arrow keys, Home and End move from row to row, and Tab still stops at each.
- **A state is a tag, never plain text.** Green worked: added, merged, sent. Red is gone, or it failed. Blue changed. Amber waits for the person reading, and no other tag has it. Gray is a state with nothing to do about it.
- **A team folder's box has the folder's color, and its rows a stronger step of it.** What is under the pointer or selected in a box is never the gray of the rest of the panel. `teamLook` and `teamVars` (`features/icons/team-look.ts`) give a box its two colors, chosen so that quiet words can be read on them in light and in dark. With the keyboard on a selected row its quiet words are plain.
- **Names are cut, tags are not.** A name with no room ends in "…" and is whole in its tooltip, in Arabic and Hebrew too, where the end is on the left. Tags, counts and times are never cut, and a count of 0 doesn't show.
- **Nothing moves.** What is selected, pointed at or under the pointer changes its color, never its weight, its size or its place.
- **One filled button on a page.** The page's own actions are 36px (`size="page"`), and the others beside it are outline or gray.
- **Narrow means a narrow column, not a narrow window.** A side panel is a container named `panel` (`@container/panel`) and a page is one named `page`, each on the element that has the full width, with the padding inside it. In a panel under 260px a row's tag that has an icon shows only the icon. A chat's row lets its time go under 230px and the name of what it is about under 210px; its title, its tags and its icons always stay, and the whole list changes at once. A page header measures itself: the places before the last one fold into "…" from the outside in, whose menu still leads to them. Then the words of the time go, then those of a view switch whose items have icons. Only then is the last place cut.
- **Times** come from `apps/web/src/lib/time.ts`: "9:04 AM" today, the weekday within the week, then the date. What leaves the app, such as an email, says its time zone too.
- **What you type goes where you type it.** In `AskHere` ↵ and ⌘↵ send and Esc closes, and no button on the page answers those keys meanwhile. When the box closes, the keyboard is back at the thing it was about.
- **A field that grows does so in every engine.** `Textarea` and `AskHere` do by themselves. In a field of your own `field-sizing-content` is enough for Chrome, but the Mac app draws with the Mac's own engine, which may not know it: `growWithWords` (`lib/grow-field`) measures the field there.
- **Signs are heard as words.** A tag whose sign isn't a word takes a `label` ("64 lines added" for `+64`), and so do the dots of an agent at work and the bar beside a change. A button with only an icon has a name, and its name is its tooltip.
- **Days are said in words.** A due date is "Today", "Wed, Dec 30", or "3 days late" in red (`dueDay`), and a finished task is never late. A list by day has the headings "Today", "Friday" and "Earlier", and a day still ahead has its date (`dayGroups`).
- **A click does the main thing, "Ask about this" points.** A click opens a thing, or edits it where people edit. The small button "Ask about this" puts the ring round it, its name in the message box and the cursor after it. Pointing never sends anything. A finger can't hover, so ··· has the same words.
- **A rule for agents is one of four words.** Always allow, Allow in Auto, Ask first or Blocked, in every list, menu and message (`ruleWords` in `lib/rule-words`). A rule shows what counts: under a lock or a floor of the workspace that is the stricter one, with a small lock and the reason beside it, and the menu leaves out what can't be picked.

### Windows

A dialog, and the small one that asks a question (`dialog.tsx`, `alert-dialog.tsx`), are one window. Its look is in `packages/ui/src/lib/window-look.ts`; a window of the app says its width and nothing else about how it looks.

- **The box** stands in the middle of the screen, 16px from its edges at least: `bg-popover`, radius 16px, `shadow-dialog`, 24px at the sides, 22px over the title, 20px under the buttons and 18px between its parts. Behind it the app fades into the page's own color (`bg-scrim`).
- **The title** is 18/26 semibold, with one quiet sentence of 14/20 under it where it needs one. × is a 28px button at its right.
- **The buttons** (`DialogFooter`, `AlertDialogFooter`) are 36px at the right, over a thin line, one of them filled at most. They get that size by themselves. `mr-auto` puts one at the left, such as "Stop sharing". They stay in view while the rest of a window higher than the screen scrolls.
- **A question** is 400px wide and only its title, a sentence and its buttons, without the line. What it does stands in the title and on the button: "Delete “roadmap.md”?", "Delete".
- **A window whose own parts reach its edge** (`p-0`: a list, a picture, two columns) gives its foot `bottom-0 mx-0 mb-0`.
- **A list that hangs out of its field** (the people to share a chat with) would be cut at the window's edge, because the window scrolls. Such a window is `flex flex-col overflow-visible`, its middle part scrolls in its place, and its foot is `relative bottom-0 rounded-b-[16px]`.
- **People in a window** are rows of 48px (`PersonRow` in `features/people/person-row.tsx`): the face at 30px, the name with a quiet line under it, and at the right what they can do, as a quiet menu, or as plain words where it can't be changed here.

### Settings pages

A setting saves by itself, so its pages have no Save button and a few parts of their own, in `features/settings/settings-page.tsx`:

- **`SettingsPage`**: the title 52px under the window's top with the page's one main action beside it, over a column of 896px in the middle. A page about one thing takes 760. At the sides 48px, in a page under 620px 24.
- **`SettingsSection`**: 34px apart, its name with a quiet count or line beside it.
- **`SettingsCard` with `SettingsRow`s**: one line around the card and one between rows. A row is 44px high at least: its name 15/22 medium, its note 13/18 quiet, its control at the right. A field is 300px wide, 240 in a page under 760. A control with no room beside the name goes under it, and in a page under 620px every field does.
- **A card about one thing** (a computer, a plan, a key) starts with `CardHead`: its mark (32 to 40px), its name 15/22 semibold with a tag beside it, a quiet line under it, and its buttons at the right, or under the words where there is no room. `CardStrip` ends one, on a quiet ground: what else is true of it, with a button or two. It is red for what went wrong or can't be undone.
- **One of a few that need a sentence each** is a `RadioCard` with `ChosenMark`, so the arrow keys move the choice. Short ones are a `Segmented`.
- **`SettingsTable`**: a table in such a card, its head 36px high and quiet, its text where a row has it. In a page under 620px it keeps the name, the control and the menu; what the other columns say stands under the name in one quiet line (`NarrowLine`). With many columns some go under 760 already. A table whose rows open something is made of elements with a table's roles (`LINK_TABLE`): the name is a link laid over its row, which Safari's engine can't do in a `<tr>`.
- **`PageDrawer`**: one thing of a page's list, 440px wide over the page's right side, over all of it in a page under 620px. It never covers the chat beside the page.
- **Nothing there yet** is one quiet line where the rows would be (`EmptyBox`), without a picture. While a list loads, its card is there with quiet bars (`SkeletonRows`). One that didn't load says why, with "Try again" (`LoadError`).
- **Someone who may not change a setting** sees its value without the control, and one line that says who can (`ManagersNote`; `PageNote` for any other quiet line under a card).
- **A switch or a menu shows the new value at once,** and goes back when the server refuses it, with the reason in a toast (`saveAtOnce` in `api.ts`). What someone types saves on ↵ and when they leave the field, also when the page goes away under it (`useSaveOnLeave`). Esc puts back what was there.
- **How things are connected** is a small `Diagram` (`features/cloud/cloud-bits.tsx`): from left to right, and from top to bottom in a page under 620px. It leaves out what the app doesn't know.
- **What people pick by looking** is a picture of the page it changes, with its name under it (Look: light or dark, and what More detail adds). `look-pictures.tsx` draws them with the app's own tokens inside `.light` and `.dark`, so they change with the app. The chosen one has a ring of 2px in the main color, 4px outside, and a check beside its name. `PictureCard` in `look-page.tsx` is a switch with such pictures under it.

## Shape and spacing

- Corner radius follows control height: 16–24px → 6px, 26–30px → 8px, 32–48px → 10px, 52px and up → 12px. A shape inside a container's corner is concentric (inner radius = outer radius − gap).
- Rows in a box follow the box: a team folder's has 12px corners and 3px around its rows, so a tree row has 9px, with or without one.
- Gray surfaces (`--muted`, `--accent`) carry a 1px border a step darker (`--border`, `#E5E6EB`). Soft panels, gray buttons, the track of a segmented control and a person's chat message have none.
- Fields, selects and search boxes show focus with a darker border only, never a glow or ring.
- No focus rings or glows anywhere. Keyboard focus (`:focus-visible` only) makes a control one shade stronger, like hover: filled controls use `--primary-hover`, what is selected `--selected-hover`, and outline buttons, fields and toasts take the `--border-focus` edge. Windows' high contrast mode is the one exception: it paints over the fills, so focus, and what is selected or on, get an outline there.
- **High contrast:** the system paints over every fill and drops every shadow there, so one block in `globals.css` (`forced-colors: active`) says the same with lines. It knows things by their marks, so use them: `bg-selected`, `bg-selected-row` or `aria-pressed`, `aria-selected`, `aria-checked` for what is selected or on, `bg-tint` for a drop target, `bg-meter-track` or `role="progressbar"` for a bar, and an empty element in a full color (`bg-primary`, `bg-success`, never a share such as `bg-primary/45`) for a dot, a square or a line that says something. A mark at one side (`border-l-2`, `border-b-2`) keeps its place with `border-transparent` where there is none, and only the real ones are drawn. People's designs and small pictures made of colors, such as a week's bars or a legend, keep their own with `forced-color-adjust-none`. Documents have a block of their own at the end of `page.css`.

## File header

One row above every open file: in Home, on the design canvas, on a task's page and on a project's Overview. It is the page's top row (`PageHeader` through `PageTop`), with the same slots in the same order for every kind of file.

- **Left:** the team folder › its folders › the file's icon and its name. When the trail doesn't fit, the middle folders fold into "…" (a menu of them) first, then the name truncates. With two or more files open the name opens the list of them (`open-files-list.tsx`).
- **Right, in this order:** who's here, how saving goes, the kind's own control, the time it last changed, and ···. A slot with nothing to show takes no room.
- **Saving** speaks only when there is something to say: "Saving…" once it takes a while, "Offline", and "Not saved · Retry".
- **The kind's own control:** Edit or Done for text and code, a small button back while a page or a table is shown as its text, the switch of a CAD model's and a circuit board's views, and their Share (see "CAD and PCB designs").
- **The time** opens the file's history in the chat's place (`useThingHistory`, `features/changes`).
- **···** has the same items for every file: Ask about this file; Change icon, Favorites, Copy link, Download, Version history; Rename, Move to…; Delete. What the person can't do is there and disabled. A kind's own items come first, above a separator: the other view (Show as Markdown, CSV or HTML; ⇧⌘M flips pages, tasks and designs), a page's Doc keys, a table's Table keys, a task's own on its page. Delete asks exactly as the tree's menu does.
- **Narrow** (beside a chat, under 640px, a container query on the row): a kind's own buttons are icons, named in a tooltip.
- In code: `Breadcrumb`, `FileTop` and `FileBarControls` (`features/files/editor/file-bar.tsx`), `FileMenu` (`file-menu.tsx`). `/dev/file-bar` shows every kind, light and dark, and narrow. A memory file has a row of its own under it.

## The message box

One box for the whole app (`Composer`, `features/chats/composer.tsx`): in a chat beside a page, in a chat alone, and on Home (`HomeBox`). What it shows is what the message uses. Its own width decides how it looks, a container query and never the page's name.

| | From 600px on | Narrower |
|---|---|---|
| Edge | 1px `--input`, radius 20px, no shadow | the same, radius 16px |
| Padding | 16px above, 10px at the sides and below | 10px |
| Words | 16/24 | 15/22 |
| Send | 32px | 30px |
| Folder and mode | their icon and name, and a chevron | the same while they fit, then the icon alone, with a tooltip |
| Model | on `--chip`, 32px high, medium | its name alone, medium |

- **The words are on top, then one row:** the plus, the folder, the mode at the left; the model, its effort, the mic and Send at the right. The box grows with its words to about ten lines, then they scroll in it.
- **What doesn't fit goes in one order:** the mode's name, the folder's, the effort (`fit-box.ts` measures the row). The effort is in the model's menu as well. The model's name is cut only after that. Icons and buttons never go.
- **Quiet names, one filled button.** The parts are `--muted-foreground` with a small chevron, and get a ground under the pointer or with the keyboard. A mode other than Auto is on the tint. The model has no logo here; its menu has them.
- **Send** is `--send`, and `--send-empty` while there is nothing to send; it never fades. While an agent works and nothing is written it is Stop, and a double click on Send only sends. It turns while a message is on its way.
- **"About"** and its chip stand over the words: what the message is about, from the page beside it. The page says what it is and its name, and the box draws the icon (`box-chips.tsx`): a file's or a folder's own, else its kind's. The chip shows only what goes out: a server from before messages could be about something takes a file, so there a task or a routine has none. Files that ride along are chips under it. Both are 26px on `--chip`, with a ×.
- **Its menus all open the same way** (`box-trigger.tsx`): over the row in a chat, under it on Home, where there is more room below. None is higher than the room it has. The folder's and the model's start on what is picked, so ↵ straight after opening changes nothing.
- **The @ list** opens above the box, and under it where there is no room above. It keeps its place while the list gets shorter. People and agents stand over the files, and are found only by how a word of their name begins: ↵ takes the first, so nobody may stand there for letters inside their name.
- **A quiet line under the words** says what a message waits for: a file that uploads, the message before it, a connection. The box doesn't move for it.
- **The edge doesn't darken with the focus:** the caret says where you type.
- **The keyboard stays with the words.** A press on an empty part of the box puts the cursor in them, and so does what ends with a click: Send, Queue, Stop, a chip's ×, the microphone's note and every menu but the microphone's.
- **Someone who may only read** gets one gray line in its place, with one button (`ViewOnlyBar`).
- **What is written is kept** outside the box (`drafts.ts`), for each chat and for a new one, in this tab. A box on another page never needs to save anything.

## Home

What Home shows while no file and no chat is open (`features/files/home`). `FilesHome` reads the data and `FilesHomeView` draws it, so `/dev/files-home` has every state from made-up data, light and dark.

- **One column, 840px wide, in the middle:** the greeting (28/36, 72px from the top), the message box, Jump back in, and "Changed since Friday". In a page under 700px the four cards are two by two and a row's team folder is its icon alone. Under 560px a row's time stands over its tags.
- **A card is a small picture of the file itself,** 108px high with radius 12px, with its icon and name under it: the start of a page, the first rows of a sheet, a design's first artboard on `--canvas`. A file without a picture has its icon there. In dark mode a page is dark, and a design keeps its own colors.
- **A row is one thing and who did it** (`ListRow`, 54px). It is a line of History: `changeEntries` says what goes into one, and `entryWords` what it is called (`features/changes`), so a change reads the same on both pages. `changed.ts` puts the comments between them, and says a row's tags and where it leads.
- **A title is the thing's own:** a page's first heading, a task's title, a pull request's title. Never the title of someone else's private chat, and never its branch.
- **"Working now"** shows with More detail on, and only while there are agents at work. Nothing else on the page differs. A row's dots move while its agent works, and while it waits for the person reading, beside the amber tag. They lie still and gray while it waits for somebody else or hasn't begun. Its seconds tick in that list alone, and the rest isn't drawn again.
- **Each section fails by itself,** and says so in its place with "Try again". While Home loads, quiet bars hold the room, and nothing moves when the words come.
- **Nothing changed** is one quiet line.

### The first day

`features/onboarding` draws what Home shows to a new company, to somebody who has just joined, and in a workspace with nothing in it (`first-day-rules.ts` says which). `/dev/files-home` has all three.

- **"Welcome to Acme" in place of the greeting,** the message box, and two or three `StartCard`s under it. Each is drawn (`ask-pictures.tsx`) in the company's main color, or the app's where none is known. A chosen card has a ring for as long as its words are in the box.
- **A card says only what is known.** `first-asks.ts` picks them from what the company's website showed and from its team folders, with no model call. None says what a page is missing or what the company sells.
- **"Finish setting up"** is `SetupRow`s, for owners and admins: from what is there now, never from what somebody clicked. A row that can't tell whether it is done isn't there.
- **The page stays as it opened.** When the first file comes in or the first chat starts, nothing moves; Home is the usual one the next time it is opened.
- **The harbor** at its foot has the room that is left, and isn't there where that is under 120px.
- **An empty folder** has no drawing of its own: its icon stands large on its team's color, with one button to bring files in.

## Designs

**All designs is a wall** (`features/design/designs`). `wall-layout.ts` places the tiles, so nothing jumps while pictures come: as many columns of 204px or more as fit, 20px apart, and each tile, newest first, goes into the shortest one. A tile shows the first artboard in its own shape, between 0.4 and 1.6 times as high as wide. The newest is two columns wide when it has artboards to show there. A picture is read and drawn only within 600px of the screen (`use-near.ts`), and until then its tile is a quiet gray in the shape this device saw last.

**An open design is its canvas** (`design-view.tsx`), and little else until someone wants it.

- **The ground** is `--canvas`, in light and in dark, for CAD models and circuit boards too. The artboards keep their own colors in both. Otterflo gives them no shadow and no round corners.
- **A name** stands 8px over its artboard, 13/20: its number in gray when there are two or more, its name medium, then New. The size is in the tooltip.
- **The strip** (`canvas/frame-strip.tsx`) lies over the canvas, 16px from its bottom, with radius 18: every artboard 86px high, neighbors in view on one gray ground, and Share. With one artboard there is only Share. A click goes there and picks nothing. What the canvas shows by itself goes above the strip (`STRIP_ROOM`).
- **The bar above it** has who's here, "2 comments" while some are open, the time, which opens the history, and ··· (`open-menu.tsx`). There is no row of tools.
- **Edit by hand** (E, `canvas/by-hand.ts`) brings the tools, the layers and the inspector, for every design on this device. What the canvas shows stays where it is when they come and go. Under 820px the layers, the inspector and the comments lie over the canvas, one at a time. The strip, and whatever the canvas shows by itself, keep to the part beside them.
- **What is picked has a ring** in `--primary`, 1.5px, 4px outside its edge with radius 2, and a white 7px square at each corner to pull. While something moves, and with the tools on, the ring stands exactly on the edge, to line things up by. An artboard can have the ring's own color, so a light and a dark hairline run along both its sides. With several picked, each has a line on its own edge.
- **One picked thing has a box to ask in** (`canvas/ask-at-picked.tsx`): `AskHere`, 340px wide, 24px under the thing with its point at it, in the middle of the artboard. Without room under it, it stands over the thing, and over something as large as the canvas at the bottom (`canvas/ask-place.ts`). It never takes the keyboard by itself, and it goes away while something moves, with another tool, and when the thing is out of sight. The chat's own box is then about the whole design. For several picked, for a reader, and where a panel leaves less than 340px, that box is about what is picked. The words belong to the design and go along to what is picked next.
- **A right click** (`canvas/canvas-menu.tsx`) is the ··· of what lies under it. It picks as a click does, so what has the ring is what the menu is about; what is picked already stays. A click on a layer picks it on an artboard that is picked too, and only a drag moves the artboard (`canvas/hit-test.ts`).
- **While an agent works**, a line in the middle of the canvas's top says what it does, with the moving dots and Stop (`activity/agent-banner.tsx`). Its outline and its cursor are `--design-mark`. What it changes just lands.
- **A key works without its button** (`canvas/keys.ts`). Whatever listens for one of its own stays on the page: Present, Share, the comments and the live data.

**Whether an agent can change a design** is asked in one place, `agents-can.ts`: not in anyone's Private, where it only reads. The message box, the New design window and an empty design take their words from it, and nothing offers what is sure to fail.

**New design** (`new-design/`) is a window 636px wide. At its top stand where the design goes (Private, then the team folders the person can add to, after the folder it was opened for when that lies deeper), the brand kit it gets there as a quiet tag, and the kind. Nothing of it is remembered. A template is one Tab stop with its neighbors, and the arrow keys pick.

## Code

A change to a repository, the lists of them and each repository (`features/code`, with `features/diff` for the code itself and `features/github` for what GitHub says). `/dev/code` has the change's page, the review page and one file's code in every state, `/dev/github-repo-page` a repository's page, and `/dev/github` the cards of a chat and a task.

- **A change's page is one column, 840px wide,** that scrolls as one: its name (26/32) with its button, what it is for, what changed, then a line each (`StateLine`) for the checks, the people, the comments and where it came from. A line with nothing to say isn't there.
- **One filled button says what comes next** (`changeView` in `change-view.ts`): Merge, Fix with Otterflo, Update branch, Review. A card in the chat beside it that asks for the same merge has a white one meanwhile. What leaves for GitHub is white. Everything else is in ···, where a gray item has its reason under the menu.
- **Nothing is said that GitHub hasn't said.** Ready, Checks failed and the number of checks show only when they are known; while they aren't, their place stays empty.
- **A file's row leads with a plain sentence** about what changed in it when there is one, and with its name when there isn't (`fileWords`). A long name is cut in its middle, so its ending stays (`FileName`).
- **Code is drawn once, by `FileDiff`,** wherever one file's lines show: 12px in the system monospace, radius 10px, with what was added and removed on `--diff-added` and `--diff-removed`. On a change's page it has one ink. On the review page keywords and values have a color each (`--code-keyword`, `--code-value`), and nothing else has.
- **At a line's left is +** for a comment, **at its right** what asks the agent about it. Both show under the pointer and with the keyboard.
- **Long files stay quick:** lines are drawn 200 at a time as they come near, a file of more than 2,000 lines starts closed, and so do lock files and what a tool made.
- **The page scrolls once.** Code that is wider than its box scrolls sideways inside it.
- **More detail** adds the change's number, its branch and the first file's lines, and nothing else.
- **A repository has one page,** in Code and on its folder in Files (`repo-content.tsx`): its name, a `Segmented` for its code, its pull requests and its branches, and the same rows as every list. In Code the address says all of it, down to the file and the filters. In Files a file opens in a tab of its own.
- **A whole file is drawn by `PlainLines`,** in the colors of the review page. What a branch added has a green edge there, never a ground.
- **In a chat and on a task** a change is a `ThingCard` with its name, its size or state, and what waits. It leads to the page and never opens the code in place.

## Apps

The page Apps (`apps/web/src/features/apps`) has a card for each app there is, one under the other: Tasks, Designs and Code. What doesn't exist yet has none.

- **A card** is 236px high with radius 16, in a column of 1000. At its left, 232px wide, stand the app's icon at 40px, its name (18/24 semibold), one quiet line that says how much is in it, the switch "In your menu" and **Open**. At its right, on the canvas gray, is a picture of what is in the app now, 196px high.
- **The picture is the person's own work,** made of what the app's pages are made of: the board of what is due this week (of all that is open, in a week with nothing due), the newest designs, the newest open changes. It is only looked at. All of it is one link with one name, what is in it is `inert`, and under the pointer or the keyboard its gray is one step stronger. It leads to the page that shows the same number.
- **Designs keep their shape.** As many of the newest as fit stand side by side at the whole height. Where they'd leave wide gaps, one more comes in and all of them are a little lower (`design-row.ts`).
- **What has no room is left out whole:** a column of the board, the empty ones first, or a change.
- **With nothing in it** an app says so in one quiet line in the picture's place ("No tasks yet"). One that couldn't be read says that there, with "Try again". The switch and Open are the same in both.
- **Narrow:** in a page under 880px the name, the switch and Open stand in a row over the picture, and under 560 the switch and Open have a row of their own.

## CAD and PCB designs

A design's `design.json` says what it is (contracts/design.md, "Kinds"): no `kind` (or `"ui"`) is a design of HTML artboards on the canvas; `"cad"` a CAD model (`model.js`, `params.json`); `"pcb"` a circuit board (`circuit.js`, `layout.json`). A kind this build doesn't know is kept as written and never opens as artboards.

- **The seam** (`features/design/kinds/registry.ts`): each kind registers a `DesignKind` from `kinds/<id>/register.ts` (loaded by `kinds/load-kinds.ts` with `import.meta.glob`, as the canvas's plug-ins are): its label and Hugeicons icon, its views (the first is how it opens), its `sourceFiles`, its `starter`, its `View`, and what Share can export (`exportFormats`). The kind's folder is its own; the registry, KindView, the Code view and the sandbox are the seam's. `KIND_BASICS` holds each kind's label, short name and icon for the places that show them before the kind registers (New design, the Designs list, the tree).
- **Where it opens** (`kinds/open-design.tsx`, `AnyDesignView`): everywhere a design opens (Files beside the tree, Design full width, beside a chat), design.json is read first (`useDesignKind`, the same query by version the canvas and the covers use, so one read), then the canvas or `KindView`. A Skeleton shows for that moment.
- **KindView** (`kinds/kind-view.tsx`): the file header (see "File header") with the same slots in the same order: who's here, the view switch (`Segmented`: the kind's views, then Code, each with its icon; ⇧⌘M flips to Code and back), Share (⇧⌘E: who can open it, then the kind's files under Export; `kinds/share-button.tsx`), the time of the last change, which opens its History beside it as for a drawing, and ···. In a narrow bar the views, Share and the time are their icons, named in tooltips. A change from History lies over the kind's View instead of replacing it, so the camera and what is picked are still there after Escape. A View folds its panels when its own width is under 860px (`useFold`). What is picked in it goes to the message box (`onPicked`: a body, a component, a net), as a layer of a drawing does.
- **The Code view** (`kinds/code-view.tsx`): a `Segmented` with the source files and their icons, the text editor every text file uses (the system monospace), and, when the design doesn't build, its errors under the editor on Mist: the alert icon in the destructive color, the place (`model.js:12:5`, Inter, tabular numbers) and the message. Choosing one opens its file with the cursor on its line. A file with an error has a destructive dot in place of its icon. A kind this build doesn't know shows a line ("This design needs a newer version of Otterflo") and its text files, design.json last.
- **Saving** (`kinds/kind-files.ts`): every file saves as text files do, over the version it was read at. The Code view's edits wait 800ms (autosave); a View's `write` (a slider in params.json, a drag in layout.json) 250ms. Someone else's save over unsaved text is a conflict: a warning alert under the bar with Show theirs and Keep mine, as in the text editor.
- **Checks** are each kind's own, in a strip at the bottom of its View: one line with the counts by severity (each with its severity icon) and Locate; expanded, the full list, where choosing one highlights its spot and frames it. Nothing stands on the model or the board (no boxes, badges or marks): problems are listed, and shown on demand.
- **The sandbox** (`kinds/sandbox`): a design's code never runs in the app's origin or on our servers. In the browser it runs in a sandboxed iframe (`sandbox="allow-scripts"`, no `allow-same-origin`, so an opaque origin with no cookies, storage or app DOM) whose document's policy blocks every request (`default-src 'none'; connect-src 'none'`, with `'unsafe-eval'` and `'wasm-unsafe-eval'` for the runtimes, and `worker-src blob:`). The runtimes are bundled into it; the app fetches a kernel's `.wasm` and hands its bytes in; typed arrays cross as transferables. One sandbox per open design (`useKindRunner`); a run over 20 seconds is stopped and reported. Agents build the same files in their run's sandbox with `otterflo-cad` and `otterflo-pcb`.
- **Lists**: the tree, tabs, the bar and Favorites mark a CAD model with the colorful cube and a circuit board with the green board (`kinds/kind-icon.tsx`). On the Designs wall each card's second line is its kind and its project or folder ("PCB · Field sensor v2"); a CAD model's or a circuit board's card shows its preview.png (see Previews), its mark at 40px on the gray until it has one, as Search's preview pane does (`kinds/kind-preview.tsx`). Design's side panel adds PCB designs and CAD models after All designs.
- **Previews** (`kinds/preview-refresh.ts`, `kinds/preview-picture.tsx`): a CAD model or a circuit board keeps `preview.png` at its top, 640 × 400 on a transparent background, drawn by the kind's runtime (its `preview` op, in the design's sandbox) or by the agent's CLI on each build. While someone who can edit has it open, KindView draws a new one about 3 seconds after the last change, once everything is saved, when the picture is missing or older than the sources (the kind's `sourceFiles`, and params.json when there is one): older by the tree's `updatedAt`, or, for the picture this tab drew, by its text. One drawing at a time; its own write is no change; a design that doesn't build or a save that fails changes nothing on screen, leaves one console line, and the same text isn't tried again. It saves with Export's write (`writeDesignFile`). Designs' cards, Search's preview pane, Files Home's tiles and a task's Designs show it object-contain, centered on their gray plate, read with the storage token as a `blob:` URL; the kind's mark while it loads and until there is one. Like a design's `index.html` it is Otterflo's, and the tree, Search and Home keep it inside its design.
- **New design**: the window's switch (Design | CAD model | PCB, the shared `Segmented`) replaces the templates with the kind's mark and the files it starts with; the API writes them (`POST /v1/workspaces/:id/designs` with `kind`). New CAD model and New PCB are also in the Designs page's ···.
- `/dev/design-kinds` shows KindView with a made-up kind, wide and at 500, light and dark, its Code view with an error, an unknown kind and a conflict, and the Designs list's tabs and cards; `?part=previews` shows preview.png on Designs, Files Home and Search, and its refresh as a slider moves.

### The sandbox

A CAD model's or circuit board's code (`model.js`, `circuit.js`) is written by people and agents, and it runs in the browser. It never runs in the app's page: each open design gets a sandbox (`apps/web/src/features/design/kinds/sandbox`), three walls deep.

1. **A page of its own, in an opaque origin.** A hidden iframe on `/kind-sandbox.html` with `sandbox="allow-scripts"` and nothing else: no `allow-same-origin` (no cookies, storage or reach into the app's page), no popups, forms, modals or navigation of the app. The page refuses to work unless its own origin is opaque and its `init` comes from its parent on the origin of its own URL, so the file framed anywhere else, or without `sandbox`, does nothing.
2. **A policy that blocks every request.** The page's `<meta>` policy: `default-src 'none'`, `connect-src 'none'`, one inline script pinned by its SHA-256, `'unsafe-eval'` (runtimes turn a model's text into a function) and `'wasm-unsafe-eval'` (kernels compiled from bytes), `worker-src blob:`. Where the server can send headers (the dev server, the web image's nginx) it adds `sandbox allow-scripts`, `frame-ancestors 'self'` and the same walls (`FRAME_HEADER_POLICY` in `frame-document.ts`). The app's own policy keeps forbidding eval and WebAssembly; it only gains `frame-src 'self'`.
3. **A worker, with the network taken away.** The design's code runs in a worker the page starts from a `blob:` URL, which inherits the page's policy. Before the runtime loads, the worker deletes `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`, `Worker`, `caches`, `indexedDB` and the rest (`frame/lockdown.ts`); `import()` is syntax, so only the policy stops it. A worker has no `document`, `parent` or `open`, and a model stuck in a loop blocks the worker's thread, never the app's.

**Why a page and not `srcdoc`.** A `srcdoc` or `blob:` frame inherits the app's own policy, which has no eval, no WebAssembly compile and no inline script, so the runtimes couldn't run there; loosening the app's policy instead would weaken the app. And an opaque-origin page can't load the app's module scripts (CORS requests from origin `null`), while `vite dev` serves modules with imports. So everything inside is bundled into classic scripts by `apps/web/vite-plugins/kind-sandbox.ts`: the page's script is inlined and hashed, the worker's travels inside it as text, and each runtime is bundled into one script whose source the app imports as a string, in its own chunk, and posts in. Nothing inside the frame is fetched from a URL but the page itself. This works the same under `vite dev` (the plugin serves the page), a production build (it emits `kind-sandbox.html`), the Docker stack's nginx (which proxies to Vite) and the desktop app (which loads the web app from its address).

**Running.** `useKindRunner(kind)` gives a design its runner; the frame starts on the first run and goes away on unmount (`createKindRunner(kind)` outside React, with `dispose()`). `runner.run(op, input, transfer?)` sends one op at a time, in order; typed arrays in `transfer` move in, and the typed arrays in a result move out (copied when they can't move: a WebAssembly memory's, or a sandbox asset). A failed run rejects with `KindRunError`: the runtime's `{ message, line?, column?, file? }`, the run's log lines, and a `code` when the sandbox stopped it (`timeout`, `start`, `crashed`, `closed`, `unknown-kind`). `ctx.log` lines reach `onLog` as they come, 1,000 per run at most. A run over 20 seconds removes the frame (and the worker with it, wherever it is stuck) and rejects with "The design took longer than 20 seconds to build and was stopped"; the next run starts a new frame.

**Adding a runtime.** A runtime is a module exporting `ops` (`runtime-types.ts`: each op gets its input and `ctx: { log, assets }`). Register it in `kinds/sandbox/runtimes.ts` with `source: () => import("<module>?kind-runtime")`, and list the files it reads as `assets: { "<name>.wasm": () => import("<file>.wasm?url&no-inline") }`: the app fetches each from its own origin once per page and hands the bytes in as `ctx.assets`. `no-inline` keeps a small file from becoming a `data:` URL, which the app's policy won't fetch. A runtime should instantiate its kernel from those bytes (Emscripten's `wasmBinary` or `instantiateWasm`), never fetch it.

**Serving it elsewhere.** A host in front of the web app must let the app frame `/kind-sandbox.html`: the web image's nginx sends that page `X-Frame-Options: SAMEORIGIN` and the headers above instead of the app's `DENY`, and a front end that adds frame headers of its own must do the same for that path.

**Checks.** `/dev/design-sandbox` runs each check through the real sandbox on the test runtime, light and dark. `node apps/web/test/sandbox/run.mjs [--preview]` runs them in a headless Chrome, probes the frame's own document under the production policy, and with `--preview` does it again against a production build; a counting server on another port says no request left the browser. The unit tests cover the protocol in Node. Chrome is what's tested; the desktop app's WebKit on the Mac is not, yet.

### The CAD Model view

A CAD model's View (`kinds/cad/model-view.tsx`; Paper mock "Model"): Components at the left, the 3D canvas, the inspector at the right, and Checks and a status line under the canvas.

- **Panels.** Components (224px, Mist) is the kit's `Tree`: a part's name with "/" nests it in an assembly (the package icon), parts carry the cube, a dot of their color, and the eye as a hover action (the closed eye stays on a hidden part, which turns gray). The inspector (272px, the ground) stacks Selected body (the name at 16px semibold, "Solid · 1 of 2"), Dimensions ("mm" at the right when every length is), Material and Inspect, each a section with a hairline under it. Fields are the kit's 28px inputs, 88px wide, right-aligned tabular figures, two decimals for millimeters; booleans are switches, options selects; the label scrubs (the east-west cursor). Read-only people get the same fields, disabled.
- **The canvas** is three.js on `--canvas`: an orthographic camera with Z up, orbit, pan and zoom toward the pointer, drawn only when something changes. Parts are lit by the sky and two lights that ride with the camera, so every side reads in light and dark; feature edges (over 24°) are a dark ink at half strength in both themes. A grid lies on the build plate in round steps (`--border`, major lines `--line-number`), and only under a model.
- **Selection** is the link's blue (`--link`): the body's feature edges at 2px, and its box's length, width and height as 1px dimension lines with extension lines, labels in Inter 11px medium with tabular figures, on a halo of the canvas's color. Measure's points, its dashed line and a located spot use the same blue; Measure's result is a popover chip ("42.10 mm", then X · Y · Z).
- **The top row** floats on the canvas, 12px in: the view select (Isometric, Front, Top, Right, Back, Bottom; "Custom view" once orbited), the display select drawn without its field (Shaded with edges, Shaded, Wireframe), then Measure (an outline icon button, the selection's gray with a blue edge while on) and Fit. The view cube (52px faces, CSS 3D, sentence-case labels at 10px) sits under it at the right; the axis triad at the bottom left is the muted gray, as in the mock.
- **Checks** is a 36px strip: "Checks", the counts in their colors ("0 errors · 2 warnings", grays at zero), the first issue with its severity icon and Locate, and the chevron that opens every check (at most 176px, scrolling). With nothing to say it shows "No issues" with the success check. Locate frames the spot and rings it for four seconds; nothing about checks stays on the canvas.
- **States.** The first build is the plain spinner with "Building the model"; later builds keep the model and show a small spinner in the status line. A build error is a popover card (the alert icon in the destructive color, the message, "model.js, line 5", Open in Code when the seam offers it), centered, or under the top row over the last model that built, dimmed to 40%. An empty model.js shows the cube mark and "Nothing to show yet".
- **Narrow** (the seam's `narrow`, or the view under 860px): both panels fold behind 28px outline buttons at the top row's ends and float under it as cards (radius 10, a hairline, the popover shadow); Fit becomes its icon.
- `/dev/cad` shows the starter, a bracket, a knob with checks, a build error, narrow, empty, building and read only, light and dark, built by the CAD runtime in the page (development only).

### The PCB views

A circuit board's View (`kinds/pcb/`) is Board, Schematic and BOM over one build from the design's sandbox (`runner.run("evaluate")`); the View only draws the result and writes `layout.json` (through `@otterflo/pcb`'s layout edits, so the view, the router and agents write one format).

- **Board** (Paper "PCB · Board"): Layers and Components on the left (240px, on Mist), the canvas, then Design checks and the status bar under it, the inspector on the right (268px). Beside a chat, both panels fold behind 28px outline buttons at the canvas's top corners and open as popover cards over it.
- **The canvas** is SVG, so it stays sharp at any zoom; 100% is 10px to the millimeter. On the gray dot grid of Design's canvas: a dark solder-mask board (`#173B2F`), front copper in warm copper (`#D29A5A`, pads `#E5C489`), back copper in blue (`#5B8EE6`, pads `#8CB2F2`), plated holes and vias in gold, front silk near white and back silk gray, the outline pale gold and the ratsnest thin light blue (1px at any zoom). The same colors in light and dark: the board is a physical thing. The layers' swatches use them (`board/board-art.tsx`, `BOARD_COLORS`).
- **Tools**: a floating palette at the top left (Select, Route; the Design toolbar's look, 28px buttons with 16px icons, the one on in the selection's gray), Route all and the zoom menu (Fit, Zoom in and out, 50%, 100%, 200%) at the top right. The board's width and height in millimeters and a 10 mm scale bar sit around it in Inter with tabular figures, in the muted text color.
- **Selection** on the board is a bright blue (`#3D7BFF`, so it reads on the dark board): the part's courtyard outlined and tinted with white corner handles. A selected net lights its copper and its ratsnest and dims the rest to about a quarter. Nothing else stands on the board: Locate frames a check's spot and pulses a ring there for a moment.
- **Inspector**: a part's reference and value as the title (14px semibold) and its MPN under it; Placement (X, Y, rotation and side, Design's 24px inspector fields, rotate and flip as 28px ghost icon buttons in its title row); Component (footprint, pins, Placed in the success color or Unplaced, Open datasheet only with a link). A net: its kind, routing (pins, tracks with their length, vias, what's left to route) and its pins. Nothing selected: Board setup.
- **Design checks**: a strip under the canvas with "Design checks", the counts (errors in the destructive color, warnings in Caution's), Checking or Up to date and the chevron; then the first issue with its severity icon and Locate (a small link button with the arrow); then one muted line of facts ("1 more warning · 48 components · 126 nets · All connections routed"). Open, the whole list scrolls in its place.
- **Status bar**: the kit's `StatusBar` at 28px: the pointer's X and Y in millimeters, then the grid (a menu), the layer the Route tool draws on and Snap on or off, each a click away.
- **Schematic**: `@otterflo/pcb`'s generated sheet (`layoutSchematic`, then `drawSchematic`'s shapes, the same ones the CLI's renders draw) on a page in the background color over the canvas gray. Bodies and pins in the text color with the page's fill, wires teal (`#0F766E`, dark `#5EC4B6`), labels' flags muted, values and pin numbers muted, references and power names semibold. A selected part or net turns the link's blue; other nets dim.
- **BOM**: a table in a column of at most 960px (References folded into ranges, Qty, Value, Footprint, MPN), Copy as CSV as an outline button, the parts left off (not populated) in a muted line under it.
- **States**: the first build is a spinner with "Building the board"; a build error a card with the message, its place (`circuit.js:7:33`, tabular) and Open Code; a circuit with no parts says so with Open Code.
- `/dev/pcb` shows the starter, the sensor sample before and after routing, its schematic and BOM, beside a chat, a broken circuit, an empty one, the first build and read only, in light and dark, built by `@otterflo/pcb`'s runtime in the page (the gallery only).

## Documents

The page editor (`apps/web/src/features/files/editor/page/page.css`) uses First Light typography, with the block design of Paper "Document components · spec". The text column is at most 720px (about 80 characters). In a pane narrower than 720px (the 500px file panel beside a chat) the side margins drop to 32px at the left and 24px at the right, so the text takes the room; the block handle shows only its ⋮⋮ there. The page's scroll area is the container for this (`@container/page`).

| Block | Size / line | Weight | Space above / below |
|---|---|---|---|
| Title (H1) | 28/34, −0.035em | 600 | 32 / 8 |
| H2 | 20/28, −0.015em | 600 | 28 / 8 |
| H3 | 16/24, −0.01em | 600 | 24 / 4 |
| H4–H6 | 14/22 | 600 | 24 / 4 |
| Body, and lists, quotes and callout text | 14/22 | 400, bold 600 | 4 / 4 (8 between paragraphs) |
| Small: tables and callout labels 14/20; captions 13/18 | | | |
| Code, inline and block | Inline: Inter 13px on the gray chip. Blocks: the system monospace, 14/20 | | on Mist, one gray for both |

- Lists: a 22px column; bullets are 5px ink dots and numbers are ink too, so the markers match.
- Callouts: tinted (see "Callouts"), radius 8, padding 10 / 14 / 12, a 16px icon and the label (14/20 semibold) in the callout's color, 4px over the text at the body size.
- Images: radius 8 and a 1px border; the Markdown title (`![alt](photo.png "Caption")`) shows as the caption, 14/20 muted, 8px under the image. The alt text is for screen readers only.
- Links to the workspace's own items (a task's ID, a path, a Markdown link to one) are drawn as chat's mention: a 14px icon and the name in the link color, underlined on hover, no box. A task shows only its ID. The line keeps its height. With the caret in one, it shows as it was written. Other links keep their underline.
- A mention's hover card: 400ms after the pointer rests, the name when the link doesn't show it (13px medium) over its facts (12px, muted) (a task's status, person and due date; a file's path).
- The @ menu: Tasks (at most 4), then Files (at most 8), each under a 12px heading with its count. A row is 40px: a 20px icon, the name with the typed part in the link color, and a muted 12px line (the task's ID and status; the file's folder).
- The bar beside what changed last: see "Agents".
- The bar over a file, its breadcrumb included: see "File header".

## CAD models

A CAD model (a design with `"kind": "cad"`, `packages/cad`) looks the same in the Model view, in its exports and in the pictures agents draw with `otterflo-cad build --render`.

- **Space.** Millimeters and degrees. Z is up, the XY plane at z = 0 is the build plate, and the front is −Y. The isometric view looks from the front right, above, so the front, the right side and the top show.
- **Part colors.** A model gives each part a hex color; a part without one takes the next of eight quiet colors (`PART_PALETTE`, `packages/cad/src/color.ts`): Slate `#8C9BB0`, Sand `#C9A57F`, Sage `#86AA94`, Lilac `#AE93BA`, Clay `#D29A86`, Mist blue `#83A8C8`, Olive `#BDB37F` and Gray `#A3A3A3`. They read on white and on charcoal, and none is the link's blue, so what is selected stands apart from any part.
- **Axes.** X red `#D14B4B`, Y green `#3E9A5A`, Z blue `#3B6FD9`, in the corner of every picture.
- **Pictures** (the CLI's `--render`, for agents to look at): orthographic; flat shading from two soft lights, with farther surfaces a little darker, so what shows through a hole reads as deeper; soft ink lines (`#2A2F3A` at 62%) where faces fold by more than 24°, where parts meet and around the outline; on a light ground (`#FBFBFC` to `#EEF0F3`, top to bottom) or transparent. 960 × 720 by default, drawn at twice the size and scaled down.
- **Numbers.** Sizes in millimeters with at most two decimals, volume in cm³, surface in cm², mass in grams from the part's material (`MATERIALS`, `packages/cad/src/materials.ts`, densities of solid parts). Numbers that change while someone drags a field use tabular figures.
- **Checks** use the shared severities: error (destructive), warning (Caution, with the triangle) and info (muted). They're listed, never drawn standing on the model; choosing one frames its point (contracts: CAD and PCB designers, section 5).

## Density

- Each fact appears once on a screen, and each screen has one main action.
- Detail lives behind menus, tabs and drawers.
- Status badges are for exceptions.
- Explain with icons and small diagrams, not sentences.
