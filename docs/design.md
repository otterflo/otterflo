# Design system

The product UI is built from [shadcn/ui](https://ui.shadcn.com) components (style `base-nova`, on Base UI) with the Otterflo theme. The components live in `packages/ui`; the web app and, later, the desktop app use the same ones.

## Color

One blue runs the product: buttons, links, selection and agents. Navy ink on white, one gray (Mist) for quiet surfaces. The four Spectrum colors of the brand blend appear together only in brand moments (the app icon, posters, the sign-in page art). All tokens are in `packages/ui/src/styles/globals.css`.

| Role | Token | Light | Use |
|---|---|---|---|
| Background | `--background` | `#FFFFFF` | Pages, cards, popovers |
| Ink | `--foreground` | `#0B1B3F` navy | Headings and primary text |
| Sidebar | `--sidebar` | `#F6F6F8` | Explorer and side panels |
| Mist | `--muted`, `--accent`, `--secondary` | `#EDEDF0` | Hover fills, quiet surfaces, inline and block code |
| Border | `--border` | `#E2E3E8` | Hairlines; fields darken to `--border-focus` `#8A93A6` on focus |
| Muted text | `--muted-foreground` | `#5B6478` | Secondary text and metadata (5.9:1 on white) |
| Primary | `--primary` | `#1559E8` | Buttons, links (`--link`), the selected tab, selection outlines, agents. White text on it is 5.8:1 |
| Primary hover | `--primary-hover` | `#0F4BCB` | Hover and keyboard focus on filled controls |
| Tint | `--tint` | `#EAF1FE` with `--tint-foreground` `#1559E8` (`--selected-foreground` on selected rows) | Selected rows and the open activity |
| Electric blue | `--otterflo-blue` | `#1F6BFF` | Brand moments only, never a control |

Status colors stay as they were: destructive `#C10007`, success `#15803D`, warning `#A16207` (always with a warning-triangle icon) and the Important violet `--important` `#6D28D9`.

### Agents

Agents are the primary blue (`--agent`, `--agent-tint` and `--agent-foreground` alias `--primary`, `--tint` and `--link`), so a color theme moves them with its accent.

- **The sparkle** is the agent mark: a four-point star (`AgentSparkleIcon` in `@otterflo/ui/lib/icons`), in the primary on its own, or white on a primary tile (`AgentTile`, solid). Never a robot, and no longer the wand.
- **Names stay in the text color.** "Claude Code for Alex Morgan" is ink; only the mark, dots, spinners and the sea carry the blue.
- **Changes waiting for Keep or Rewind have no fill**: a fill in the selection's blue would read as selected text. In a document the changed text takes a dotted primary underline, 1.5px dots 4px under it (at 1px a dotted line reads gray), the sparkle tile sits in the left margin, and hovering the change (or putting the caret in it) shows a small Keep / Rewind pill with the agent's name and when. A sheet's changed cells take the same dotted underline, and their column header the sparkle; a text file's changed lines a 2px blue line at the left.
- **On a design**, agents' outlines, cursors and name flags are the primary blue (`#1559E8` on the canvas, whatever the theme).
- **In the live view**, an agent's face, cursor and flag are the primary blue; people's eight colors never include a blue (see "Live view colors").

### Dark mode

Dark mode is a navy ground with the same roles:

| Role | Value | Use |
|---|---|---|
| Background, sidebar, card, popover | `#0B1B3F`, `#081531`, `#10234B`, `#132852` | Navy ground; panels step up in lightness |
| Mist, accent | `#162C57`, `#1A3260` | Quiet surfaces and hover fills |
| Border | white at 10% | |
| Text, muted text | `#F2F4F8`, `#9AA6C0` | |
| Primary | `#1F6BFF` with white text | Filled buttons and controls |
| Primary hover and focus | `#3D80FF` | One shade lighter |
| Link | `#7FA6FF` | Links, blue text, and the halftone sea's dots |
| Tint | `#15306A` with the foreground `#F2F4F8` on it (`--selected-foreground`; no blue text in dark) | Selected and current rows, the open activity, the side panel's New |
| Important | `#C4B5FD` | The Important callout's label and icon |
| Destructive | `#FA695C` | Warm red for text and icons |

### Callouts

Document callouts (GitHub alerts) are a light fill of their own color, with no rule at the side. Label and icon take the color; the text stays ink.

| Callout | Color | Fill, light | Fill, dark |
|---|---|---|---|
| Note | `--tint-foreground` (the primary in light, `#A9C4FF` in dark) | `--tint` (`#EAF1FE`) | `--tint` |
| Tip | `--success` | `#EAF6EE` | 28% green on the ground |
| Important | `--important` `#6D28D9` | `#F3EEFE` | 30% violet on the ground |
| Warning | `--callout-warning-foreground`: `#854D0E` in light, `--warning` in dark | `#FCF4DF` | 30% yellow on the ground |
| Caution | `--destructive` | `#FDECEC` | 30% red on the ground |

The fills are `--callout-note`, `--callout-tip`, `--callout-important`, `--callout-warning` and `--callout-caution`. Each label is 4.5:1 or more on its fill, in light and dark (measured: light Note 5.1, Tip 4.5, Important 6.3, Warning 6.3, Caution 5.6; dark Note 7.2, Tip 7.3, Important 7.4, Warning 7.4, Caution 4.6). Warning's label and icon use a darker amber than `--warning`, so its fill stays the same.

### Live view colors

People editing together each get one of eight colors, by the index the storage service hands out (contracts/live.md, "Colors"): Cocoa `#6F4E37`, Teal `#0F766E`, Plum `#86198F`, Olive `#3F6212`, Sky `#075985`, Berry `#9D174D`, Navy `#1E3A8A`, Cyan `#0E7490`. Blue is the agents' color, so no person gets it; Sky and Cyan lean green of it, and Navy is far darker. All pass 4.5:1 under white text.

### The halftone sea

The halftone sea (`HalftoneSea` in `packages/ui`) is Otterflo's mark for "an agent is working", here, now, and it means nothing else:

- One meaning only: never a texture, a divider, a background or a loader for data.
- Small and contained, never behind text: `glyph` (16×12) in an icon's slot, `row` (22×12) beside 13px text, `icon` (22×16) on the activity bar, `header` (34×18) in a header or banner, `frame` (64×28) beside an artboard's name on the design canvas.
- The agent blue while working (`--sea`: the primary in light, the lighter link blue in dark, so the dots read on navy; in another color theme, that theme's). Flat and gray when done. Words that sit with a working sea in a strip, chip or status line are ink, like agents' names (shared components: `TaskCard`, `TaskList`, `RunRow`); a few feature screens still use the tint foreground there and move over as they are touched.
- A run at work with nothing more exact to say shows its otter word instead of "Working" ("Paddling", "Paddling for 42s · $0.04"): one of 32, picked from the run's id, so everyone watching sees the same word (`apps/web/src/features/chats/working-words.ts`). Labels that say more stay: "Thinking", a step's name, "Waiting for you", "Worked for 1m 12s". Screen readers hear "Working".
- A run waiting for the person keeps its sea, and its words turn amber (the warning color). The Running item's one badge is amber then.
- The tide rises with progress only where the steps are known.
- Under reduced motion it is one still frame; the words carry the state.

Loading data, saving and uploads keep the plain spinner (`Spinner variant="current"`). On a design, layers an agent writes show as a dot screen in the primary (`--sea-build`), then resolve through a growing dot mask (render-time only; exports and Present never show it).

### Team colors

Each team folder shows a small rounded square with its color as a gradient (`linear-gradient(in oklab 135deg, from, to)`) and a white icon. Saffron takes an ink icon, because white on yellow fails contrast.

| Key | From | To |
|---|---|---|
| `indigo` | `#4A12E0` | `#6A22EC` |
| `violet` | `#8A24E6` | `#B01ED0` |
| `magenta` | `#D81FB0` | `#FF2E8A` |
| `red` | `#FF3A64` | `#FF4A2A` |
| `orange` | `#FF7A30` | `#FF9636` |
| `saffron` | `#FFC23D` | `#FFD24D` |

### File icons

Folders and files look different at a glance, as in a code editor. A folder is blue with a light fill (`--folder`, `--folder-fill`); a project's folder, a repo's folder and a `Tasks` folder take the same blue, and only the folder outline fills. Each file kind has its own color, which wins over the color around it: sheets green, PDFs red, images, video and audio pink, code teal, designs violet. Pages, text and other files stay gray. In a tree's selected row the icons take the selection's color, and a folder fills with its tint. `FileIcon`, `FolderIcon`, `DesignIcon` and `NodeIcon` draw this; `fileIconColor` says each kind's color.

| Token | Light | Dark |
|---|---|---|
| `--folder` | `#2F7FD8` | `#6AAEF0` |
| `--folder-fill` | `#D9E9FB` | `#1C3452` |
| `--file-sheet` | `#16A34A` | `#4ADE80` |
| `--file-pdf` | `#DC2626` | `#F87171` |
| `--file-media` | `#C026D3` | `#E879F9` |
| `--file-code` | `#0D9488` | `#2DD4BF` |
| `--file-design` | `#7C3AED` | `#A78BFA` |

### Item icons

Any file, folder, project, task, design or teamspace can carry its own icon in place of its type icon (contracts: icons and design links). One picker sets it, with the tabs **Emoji**, **Icons** and **Upload**, and **Remove** at the right; it is 320 px wide, with 34 px cells and 20 px glyphs.

- **Icons** are a curated set of 36 outline Hugeicons (`features/icons/icon-set.ts`), drawn in one of eight icon colors. Navy draws as the foreground, so it reads on the dark navy ground too.
- **Upload** takes a PNG, JPG or GIF up to 5 MB and crops it to a centered square in the browser (at most 256 px). A GIF that is already square keeps moving. Never SVG.
- **Where it shows:** tree rows, Favorites, tabs, breadcrumbs, search results, Files Home cards and page headers (large, with **Change icon** on hover). In task lists and boards the status circle stays first and the icon follows it.
- **Teamspaces:** with no icon, a teamspace is its team color square with its first letter; an emoji or upload fills the square, and a curated icon draws white on the team color.
- Draw every item's mark with `ItemIcon` (`features/icons`), passing the type icon as its fallback; teamspaces with `TeamFolderSquare`. Agents never set an icon.

| Key | Color |
|---|---|
| `navy` | `#0B1B3F` (the foreground in dark mode) |
| `blue` | `#1559E8` |
| `teal` | `#0F766E` |
| `red` | `#E5484D` |
| `orange` | `#F76B15` |
| `pink` | `#E93D82` |
| `amber` | `#D99A1E` |
| `gray` | `#8A93A6` |

### Themes

A person picks a color theme in Settings › Account › Appearance (or "Use the … theme" in the command palette), apart from Light, Dark or System. Both choices are per device. Every theme has a light and a dark side; Otterflo's own blue look is the default.

| Theme | Feel | Accent, light / dark | Folders, light / dark |
|---|---|---|---|
| Otterflo | Blue, the brand | `#1559E8` / `#1F6BFF` | `#2F7FD8` / `#6AAEF0` |
| Kelp | Sea green | `#0D7356` / `#0B7358` | `#1F8A66` / `#5CC9A0` |
| Riverbed | Slate and river blue | `#1F56D6` / `#2459D6` | `#2D6CCC` / `#7AA8F5` |
| Sandbar | Warm paper and plum | `#7B2D57` / `#9A3B6E` | `#9A4F76` / `#DC94B8` |
| Pebble | Graphite | `#171717` / `#EDEDED` | `#3D3D3D` / `#CFCFCF` |

- **What a theme changes:** surfaces, text, borders, the accent (buttons, links, focus), the selection tint, and the file icons' colors. Agents follow the accent: the agent tokens and the halftone sea alias the primary, so a theme never sets them. Each file kind keeps a color of its own within the theme's palette, so the kinds still tell apart.
- **What stays in every theme:** success, warning, destructive, the callouts, the team colors and the brand blend. These colors mean something, so a theme never moves them.
- **Contrast:** text 4.5:1 or more on the surfaces it sits on, icons 3:1 or more on the background and the sidebar, in light and dark.
- **Pebble's links** are the color of its text, so they are underlined.
- **In code:** `packages/ui/src/styles/themes.css` holds each theme's tokens. `data-theme` on `<html>` picks one; no attribute is Otterflo's look. An element with `data-theme` and its own `light` or `dark` class shows that theme by itself, which is how the picker draws its previews. `apps/web/src/lib/theme/color-theme.ts` saves and applies the choice, and `/dev/themes` shows every theme side by side in development builds.

### The brand blend

Brand moments use one 45° linear gradient, bottom-left to top-right: indigo, then magenta, pink-coral and red-orange, with a short saffron end. It is baked into 61 sRGB stops so every renderer draws the same thing, and it is defined once, as `--otterflo-blend` (with `--otterflo-blend-fallback`, `#D63695`) in `packages/ui/src/styles/globals.css`, copied from the brand files. Use the `otterflo-blend` utility, or `otterflo-blend-grain` on large sizes, which lays a gray grain over it (overlay, about 36%). App tiles at 32px and below have no grain.

## The otter

The mark is one solid shape with the eyes, nose and mouth cut out (Paper, "Logo · icon only", board L-IO-10). The approved files are in the brand folder `mark-v2`; the code draws them with `OtterMark` and `OtterLockup` in `@otterflo/ui`.

| Where | Drawing |
|---|---|
| 24px wide and up | The whole mark |
| 17–23px | Whole-pixel cut, no mouth |
| 16px and below | Whole-pixel cut, no mouth, no whiskers |
| App icon tile | White mark on the brand blend: 70% of the tile, 80% below 48px, 86% without whiskers below 24px (the favicon) |
| macOS menu bar | Template image, 16pt tall |
| Mark with the word | The outlined lockup, never the mark beside live text: the head is 1.35× the cap height, centered on the cap band, 0.2× the cap height from the O |

## Type

| Font | Use |
|---|---|
| Inter | All UI text. Weights 400, 500, 600 and 700 |
| Geist Mono | Code, terminal output, API keys and file contents shown as code. Nothing else |

Labels are sentence case in Inter. No uppercase, letter-spaced or monospace labels.

Selection never changes weight. A selected row, tab, menu item or activity shows it with color and its background (blue text on the tint in light, the foreground on the tint in dark, or a check); its text keeps the weight it has when not selected, so nothing shifts when the selection moves.

## Sizes and density

The product UI follows Notion's proportions: 14px body text, 13px for what's secondary, and 11px only where it must be tiny. It stays compact, so the space goes to content. Marketing pages use their own, larger scale. The sizes are the Tailwind tokens in `packages/ui/src/styles/globals.css` (`text-2xs` 11/14, `text-xs` 13/18, `text-sm` 14/20, `text-md` 16/22, `text-lg` 20/28); components use the tokens, not pixel sizes.

### Web and desktop

| Role | Size |
|---|---|
| Body: the side panel, tabs, menus, list and table rows, settings, chat messages, the ask box | 14px, line height 20px (`text-sm`) |
| Secondary text and metadata | 13px, line height 18px (`text-xs`) |
| Tiny badges and counts, key chips | 11px, line height 14px (`text-2xs`) |
| Activity bar names | 10px |
| Panel and section titles | 14px semibold |
| Dialog titles | 16px semibold (`text-md`) |
| Settings page titles | 20px semibold (`text-lg`) |
| Sign-in and onboarding headings | 20–22px semibold |
| Document headings in previews | H1 16px, H2 and H3 14px semibold |
| Documents in the page editor | See "Documents" |

| Control | Height | Label | Radius |
|---|---|---|---|
| Button, default | 28px | 14px medium, 10px side padding | 8px |
| Button, small | 24px | 13px medium, 8px side padding | 6px |
| Button, large (sign-in and onboarding only) | 32px | 14px medium | 10px |
| Icon button | 28px (16px icon), small 24px (14px icon) | | 8px, small 6px |
| Input and select in the app | 28px | 14px | 8px |
| Input in forms (settings, sign-in) | 32px | 14px | 10px |
| File tree row, side panel row, settings navigation | 30px, 14–16px icons | 14px | 6px |
| Menu and select item | 30px | 14px | 6px |
| Side panel | 280px by default (people resize it, 200–480) | | |
| Table and list row | 34–36px | 14px | |
| Top row (side panel header, chat header, tab bar, page headers; no title bar) | 40px | | |
| Tab bar (tabs 34px, 6px below its top, 8px in, 2px apart, rounded tops 8; the open tab a card in the content's color with a hairline on its top and sides) | 40px | | 8px top |
| Footer row across the activity bar and side panel (workspace menu, statuses, help; no status bar) | 44px | 13px | |
| Activity bar | 60px wide, 52px items, 24px icons over 10px names | | 10px |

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
| Main action: Allow once, Create, Save, Share, Invite, Start, Go, Continue, Keep | ⌘↵ | Ctrl ↵ |
| Cancel, close, dismiss | Esc | Esc |
| Deny, reject, Rewind, discard | ⌘⌫ | Ctrl ⌫ |
| Always allow (deliberately harder to press) | ⌥⌘↵ | Ctrl Alt ↵ |
| Send a message | ↵ (⇧↵ adds a line) | ↵ |
| Stop a running agent | ⌘. | Ctrl . |
| Command palette (search) | ⌘K | Ctrl K |
| Search, with the preview on | ⌘⇧F | Ctrl Shift F |
| Ask (in the palette) | ⇧↵ | Shift ↵ |

- Shortcuts act on whatever has focus: an open dialog first, then the focused card, bar or form. So ⌘↵ in an approval card and ⌘↵ in the Keep / Rewind bar never collide.
- Shortcuts never bind page-wide implicitly. A button's shortcut works only inside a scope: dialogs, alert dialogs, sheets and cards are scopes, and any other panel, bar or form opts in with `ShortcutScope`. A page opts in by wrapping its main content in `<ShortcutScope page>`, which also takes keys while nothing has focus. Use one page scope per page.
- Cancel in an alert dialog shows Esc on its chip by default.
- The chip sits after the label with a 6px gap. It is 16px tall in 28px buttons and 14px in 24px buttons, with 4px side padding, 4px radius and Inter 11px medium.
- On filled buttons the chip is white at 18% with white text, in both themes. On outline, secondary, ghost and soft destructive buttons it is Mist (`#EDEDF0`) with muted text; in dark mode those chips are white at 12% with `#C2CADB` text.
- An approval card needs about 408px for its three buttons with chips; don't make it narrower.
- Mac shows symbols with no plus signs (`⌘↵`). Windows and Linux show `Ctrl ↵`. Esc is written as "Esc".

## Components and icons

- Use a shadcn component wherever one fits. Customize with variants, CSS variables and `className`, not one-off components.
- Icons are [Hugeicons](https://hugeicons.com) (`@hugeicons/react` with `@hugeicons/core-free-icons`), never Lucide, except the left bar's nine (below) and the agent sparkle. Add `aria-hidden` to decorative icons.
- Ghost icon buttons (panel toolbars) use muted gray icons that turn ink on hover, on keyboard focus, and while open or pressed.
- AI agents are shown with the sparkle, a four-point star in the primary (`AgentSparkleIcon`, or `AgentTile` for a tile), never a robot.
- Third-party tools (GitHub, Postgres, Google Drive…) are shown with their real logos on a rounded tile in the brand's color.

### Left-bar icons

The activity bar uses Otterflo's own icons (Paper "Left bar icons · first pass", the "Ours" bar), drawn on a 24 grid with 1.5 round strokes, pebble corners and a quiet wave: Home (a house with a wave in its door), Inbox (a tall box, a low wave), Chats (a round bubble with dots), Design (a palette), Tasks (hanging columns), Routines (plays on repeat) and Plugins (a plug meeting its socket). Search (the handle floats off) and Apps (four tiles, one round) are drawn for the set and not in the bar: search is the ⌘K palette.

- The shapes are in `packages/ui/src/lib/activity-icons.ts`, in Hugeicons' format, so `HugeiconsIcon` draws them anywhere (the command palette uses them). `ActivityIcon` (`@otterflo/ui/components/activity-icon`) draws them with their weights.
- Regular (1.5) everywhere; Bold (2.1) at 16px. Dots are round caps at their own size, a little bigger at Bold.
- The open activity: the tile on the tint, the icon and its name in the tint foreground, and the icon's outline filled with 10% of its own color. Same weight and shape, so nothing moves.
- Order: Home, Inbox, Chats, Design, Tasks, Routines, Plugins.

Base UI differs from the Radix-era shadcn:
- Links styled as buttons: put `cn(buttonVariants({ variant, size }))` on the link. Always wrap `buttonVariants` in `cn()`.
- There is no `asChild`; use `render={<Component />}`.
- Menu items use `onClick`. `DropdownMenuLabel` must sit inside a `DropdownMenuGroup`.
- `AlertDialogAction` does not close the dialog; close it from state.

### The command palette (search)

Search has no page: it is the ⌘K palette (`shell/command-palette.tsx`, `features/search/palette.tsx`), on every screen.

- **Two sizes.** Compact for quick-open: 560 wide, as tall as its rows. Large while an answer or a preview shows: up to 1000×720, the rows in a 46% column (360 to 480) and the preview filling the rest. The preview needs a window 960 wide; narrower, an answer still takes the large size without it.
- **Chips under the field:** Everything, Files, Chats and Tasks, a divider, then the teamspace menu; 24px ghost buttons, the one that's on in the tint (same weight). The preview's button (the right-panel glyph) sits at the right in a wide window.
- **Rows** are 32 high; a result that matched inside adds a 12px gray line with the matched words in the text color. The Ask row ("Ask: …", ⇧↵) is first but takes ↵ only when the query reads like a question.
- **The answer** is a card above the rows: Otterflo with the sparkle, the halftone sea while it works, a small gray number wherever it cites a source, the cited sources as chips under it, and Ask a follow-up.

## Shape and spacing

- Corner radius follows control height: 16–24px → 6px, 26–30px → 8px, 32–48px → 10px, 52px and up → 12px. A shape inside a container's corner is concentric (inner radius = outer radius − gap).
- Rows that stack edge to edge in a column take one step less: tree rows (26px) use 6px, activity-bar items (32px) use 8px.
- Gray surfaces (Mist, `#EDEDF0`) always carry a 1px border a step darker (`#E2E3E8`).
- Fields, selects and search boxes show focus with a darker border only, never a glow or ring.
- No focus rings or glows anywhere. Keyboard focus (`:focus-visible` only) makes a control one shade darker, like hover: filled controls use `#0F4BCB` (dark mode `#3D80FF`), outline buttons and fields darken their border to `#8A93A6`.

## Documents

The page editor (`apps/web/src/features/files/editor/page/page.css`) follows Notion's proportions on a 4px grid, with the block design of Paper "Document components · spec". The text column is at most 720px (about 80 characters). In a pane narrower than 720px (the 500px file panel beside a chat) the side margins drop to 32px at the left and 24px at the right, so the text takes the room; the block handle shows only its ⋮⋮ there. The page's scroll area is the container for this (`@container/page`).

| Block | Size / line | Weight | Space above / below |
|---|---|---|---|
| Title (H1) | 32/40, −0.02em | 700 | 32 / 8 |
| H2 | 24/32, −0.015em | 600 | 28 / 8 |
| H3 | 20/28, −0.01em | 600 | 24 / 4 |
| H4–H6 | 16/24 | 600 | 24 / 4 |
| Body, and lists, quotes and callout text | 16/24 | 400, bold 600 | 4 / 4 (8 between paragraphs) |
| Small: tables, captions, callout labels | 14/20 | | |
| Code, inline and block | Geist Mono 14px (blocks 14/20) | | on Mist, one gray for both |

- Lists: a 22px column; bullets are 5px ink dots and numbers are ink too, so the markers match.
- Callouts: tinted (see "Callouts"), radius 8, padding 10 / 14 / 12, a 16px icon and the label (14/20 semibold) in the callout's color, 4px over the text at the body size.
- Images: radius 8 and a 1px border; the Markdown title (`![alt](photo.png "Caption")`) shows as the caption, 14/20 muted, 8px under the image. The alt text is for screen readers only.
- An agent's change waiting for review: see "Agents".
- Breadcrumbs over a file: when the trail doesn't fit, the middle folders fold into "…", a menu of them, and the team folder, the last folder and the file's name stay readable ("Fernway › … › docs › Launch plan.md"). If even that is too wide, the folders give way before the file's name.

## Density

- Each fact appears once on a screen, and each screen has one main action.
- Detail lives behind menus, tabs and drawers.
- Status badges are for exceptions.
- Explain with icons and small diagrams, not sentences.
