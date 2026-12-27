# Design system

The product UI is built from [shadcn/ui](https://ui.shadcn.com) components (style `base-nova`, on Base UI) with the Otterflo theme. The components live in `packages/ui`; both the web app and the desktop app use them.

## Color

One blue runs the product: buttons, links, selection and agents. Ink on white, with Mist for the side panel and a few quiet grays (Paper "Otterflo — First Light", Foundations). The four Spectrum colors of the brand blend appear together only in brand moments (the app icon, posters, the sign-in page art). All tokens are in `packages/ui/src/styles/globals.css`.

| Role | Token | Light | Use |
|---|---|---|---|
| Background | `--background` | `#FFFFFF` | Pages, cards, popovers |
| Ink | `--foreground` | `#0E0F12` | Headings and primary text |
| Mist | `--sidebar` | `#F8F8FA` | Explorer and side panels |
| Muted | `--muted` | `#F5F5F7` | Quiet surfaces, inline and block code |
| Hover | `--accent` | `#EDEDF0` | Hover fills, key chips |
| Secondary | `--secondary` | `#F2F3F6`, `--secondary-hover` `#E5E6EB` | Secondary buttons |
| Subtle | `--subtle` | `#F1F2F5` | A person's message in a chat. Dark mode and the color themes use their `--muted` |
| Line | `--border` | `#E5E6EB` | Hairlines; fields darken to `--border-focus` `#8A93A6` on focus |
| Slate | `--muted-foreground` | `#555E6E` | Secondary text and metadata (6.5:1 on white, 6.2:1 on Mist) |
| Primary | `--primary` | `#1559E8` | Buttons, links (`--link`), the selected tab, selection outlines, agents. White text on it is 5.8:1 |
| Primary hover | `--primary-hover` | `#0F4BCB` | Hover and keyboard focus on filled controls |
| Tint | `--tint` | `#EAF1FE` with `--tint-foreground` `#1559E8` (`--selected-foreground` on selected rows) | Selected rows and the open activity |
| Electric blue | `--otterflo-blue` | `#1F6BFF` | Brand moments only, never a control |

Status colors: destructive `#C10007`, success `#15803D`, warning (Caution) `#925508` (6:1 on white, always with a warning-triangle icon) and the Important violet `--important` `#6D28D9`.

### Agents

Agents are the primary blue (`--agent`, `--agent-tint` and `--agent-foreground` alias `--primary`, `--tint` and `--link`), so a color theme moves them with its accent.

- **The otter face** identifies the built-in agent. Use its small glyph in running text and the white face on a solid primary tile in the composer. Keep the mouth legible at small sizes.
- **Names stay in the text color.** "Claude Code for Alex Morgan" is ink; only the mark, dots, spinners and the sea carry the blue.
- **Changes waiting for Keep or Rewind.** In a document each changed passage sits on the tint (`--agent-tint`), 5px around its text with radius 8, drawn behind the text so the column never moves, and the agent's 20px face tile sits in the left margin. Under the current passage one row keeps or rewinds the whole change: Keep (filled, round), Rewind (ghost), the agent and when in muted text, then "1 of 3" with the arrows when there are more. Pages have no floating bar. Anyone but the person the agent worked for sees the tint with a quiet "Suggested by Otterflo" line inside it, and no buttons, for a day after the change (each person's Keep is their own). A sheet's changed cells have no fill, which would read as selected cells: they take a dotted primary underline, 1.5px dots 4px under the text (at 1px a dotted line reads gray), and show their values in the agent blue (`--agent-foreground`), semibold; their column header carries the agent's face (another agent's logo for other agents), and the sheet's footer counts them and holds Rewind and Keep. A text file's changed lines take a 2px blue line at the left.
- **On a design**, agents' outlines, cursors and name flags are the primary blue (`#1559E8` on the canvas, whatever the theme).
- **Keep and Rewind on a design** are a bar at the bottom of the canvas on the popover surface (white in light; 64 high, radius 12, a hairline): the agent's tile, a sentence saying what changed ("Otterflo updated the headline", "Otterflo updated 3 layers"), Rewind (ghost) and Keep (filled), with arrows only when more than one artboard changed (`KeepBar layout="card"`).
- **In the live view**, an agent's face, cursor and flag are the primary blue; people's eight colors never include a blue (see "Live view colors").

### Dark mode

Dark mode is a charcoal ground with the same roles:

| Role | Value | Use |
|---|---|---|
| Background, sidebar, card, popover | `#181818`, `#232323`, `#181818`, `#232323` | Charcoal ground with lighter panels |
| Mist, accent | `#303030`, `#343434` | Quiet surfaces and hover fills |
| Border | `#383838` | |
| Text, muted text | `#F5F5F5`, `#B4B4B4` | |
| Primary | `#2462E2` with white text | Filled buttons and controls |
| Primary hover and focus | `#1E56CD` | One shade darker |
| Link | `#95B6FF` | Links, blue text, and the halftone sea's dots |
| Tint | `#223558` with the foreground `#F5F5F5` on it (`--selected-foreground`; no blue text in dark) | Selected and current rows, the open activity, the side panel's New |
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
- The agent blue while working (`--sea`: the primary in light, the lighter link blue in dark, so the dots read on charcoal; in another color theme, that theme's). Flat and gray when done. Words that sit with a working sea in a strip, chip or status line are ink, like agents' names (shared components: `TaskCard`, `TaskList`, `RunRow`); a few feature screens still use the tint foreground there and move over as they are touched.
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

The file browser uses 48 marks for documents, data, media, code, system files and workspace items. Each uses a distinct silhouette or internal detail at 14–16 px. A theme can tint the fills with the accents below. Unknown formats get a neutral page. Ordinary folders keep their blue outline and light fill.

`fileIconKind` maps file names, compound extensions and media types to icons. `NodeIcon` handles Otterflo roles such as project and design. Known task statuses and user-selected icons still take priority. File previews and editing use a separate classifier.

### Projects and connected items

Use the coral project folder across Files, Tasks and chat unless the project has a custom icon. A repository uses the branch mark. In Plugins, use the provider logo for discovery, the category when the logo is unavailable and the generic plug for unknown plugins.

A mounted database uses the blue cylinder with a plug. A saved database file uses the teal cylinder. Use the table, view, materialized view and foreign table marks when the relation type is available. Fall back to a table when it is missing. Show access, sync state and connection health separately so the same object stays recognizable.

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

Any file, folder, project, task, design or Team Folder can carry its own icon in place of its type icon (contracts: icons and design links). One picker sets it, with the tabs **Emoji**, **Icons** and **Upload**, and **Remove** at the right; it is 320 px wide, with 34 px cells and 20 px glyphs.

- **Icons** offers 136 standalone marks on Team Folders, subfolders and projects, and 36 outline icons for other items. Both sets use eight icon colors. Navy draws as the foreground, so it reads on the dark ground too.
- **Upload** takes a PNG, JPG or GIF up to 5 MB and crops it to a centered square in the browser (at most 256 px). A GIF that is already square keeps moving. Never SVG.
- **Where it shows:** tree rows, Favorites, tabs, breadcrumbs, search results, Files Home cards and page headers (large, with **Change icon** on hover). In task lists and boards the status circle stays first and the icon follows it.
- **Team Folders** show a standalone icon in the team color. A chosen emoji, image or icon replaces the default symbol. The same picker is available on subfolders.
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

### Themes

A person picks a color theme in Settings › Account › Appearance (or "Use the … theme" in the command palette), apart from Light, Dark or System. Both choices are per device. Every theme has a light and a dark side; Otterflo's own blue look is the default.

| Theme | Feel | Accent, light / dark | Folders, light / dark |
|---|---|---|---|
| Otterflo | Blue, the brand | `#1559E8` / `#2462E2` | `#2F7FD8` / `#6AAEF0` |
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

The mark is the otter’s face without whiskers. The ears define its width. The eyes, nose and mouth show the background through the face. Use `OtterMark` for the icon and `OtterLockup` for the face with the outlined word. Both live in `@otterflo/ui`.

| Where | Drawing |
|---|---|
| 24px wide and up | Full face |
| Below 24px | Compact face with eyes and nose |
| App icon tile | Measure ear to ear across the colored square. Use 60% of its width at 48px and up, 65% at 24–47px and 70% below 24px. Omit the mouth below 24px. |
| macOS menu bar | Monochrome template with a 19.2 × 12pt face centered in a 20 × 18pt canvas. Keep the 3 × 1pt mouth cutout below the nose. |
| Mark with the word | Use the outlined word. Center the face on the capital letters at 1.125× their height. Leave one third of that cap height between the ear and the O. |

## Type

| Font | Use |
|---|---|
| Inter | All UI text. Weights 400, 500, 600 and 700 |
| Menlo, Consolas, Droid Sans Mono | Code only (`font-mono`): the fonts VS Code uses, each system's own |

Inter is the font of the interface: every word in the app, paths, names, keys and inline code included. No serif, no display face, no shipped monospace. Where characters must line up (code blocks, the code and text editors, the terminal, diffs and commands to copy) the text uses the font VS Code uses on that system (`font-mono`, chosen 2026-12-18): Menlo on the Mac, Consolas on Windows, Droid Sans Mono on Linux, then the system's monospace. Never anywhere else. Code where it is read as code (editors, viewers, diffs, logs, code blocks and the terminal) uses VS Code's default size too: 12px on 18px lines on the Mac, 14px on 19px elsewhere (`text-code`, from `data-platform` on the page). It keeps the system's own text smoothing and shows no ligatures, so code reads crisp and exactly as typed.

Labels are sentence case in Inter. No uppercase, letter-spaced or monospace labels.

Selection never changes weight. A selected row, tab, menu item or activity shows it with color and its background (blue text on the tint in light, the foreground on the tint in dark, or a check); its text keeps the weight it has when not selected, so nothing shifts when the selection moves.

## Sizes and density

Chat and documents read at the side panel's scale, 14px, with a little more line (22px) than lists (the founder, 2026-12-13). Chat turns are 32px apart with 12px between paragraphs. The transcript and composer share a maximum width of 720px.

### Web and desktop

| Role | Size |
|---|---|
| Side panel, tabs, menus, list and table rows, settings, the ask box | 14/20 (`text-sm`) |
| Chat messages, a person's and an agent's (`ChatMarkdown reading`), the message box, and document text | 14/22 (`text-reading`), 12px between paragraphs in chat |
| A person's message in a chat | On `--subtle` with no border, radius 14px, 14px × 8px padding, at most 498px wide (85% in a narrow pane); turns 32px apart |
| Page headings | 32/38, semibold, −0.035em |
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
| Home navigation and file tree row | 26px, 44px on touch devices | 14px | 6px |
| Settings navigation | 30px | 14px | 6px |
| Task row and disclosure header | 48px and 36px | 14px | |
| Menu and select item | 30px | 14px | 6px |
| Side panel | 280px by default (people resize it, 200–480) | | |
| Table and list row | 34–36px | 14px | |
| Top row (side panel header, chat header, tab bar, page headers; no title bar) | 40px | | |
| Tab bar (tabs 34px, 6px below its top, side by side with no gap, rounded tops 8; the first tab starts at the pane's left edge, its left hairline on the pane's divider, or after the reopen button; the open tab a card in the content's color with a hairline on its top and sides) | 40px | | 8px top |
| Footer row across the activity bar and side panel (workspace menu, statuses, help; no status bar) | 44px | 13px | |
| Activity bar | 60px wide, 52px items, 24px icons over 10px names | | 10px |

In the desktop app and on the web the panel toggle sits before the title, 18px from the left bar on the Mac (clear of the traffic lights) and 8px elsewhere (`panelToggleInset`); a closed panel's reopen button sits at exactly the same spot, so it never moves. The 40px header divider continues across the activity bar. Mac traffic lights or a small Otterflo face always occupy that corner, so the activities never move. When the panel closes, its reopen button moves to the start of the top row of the pane beside the bar (`LeadingPanelToggle`: page headers, tab bars, the chat header, and a 40px row on pages with no header), never into the bar.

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
| Send a message | ↵ or ⌘↵ (⇧↵ adds a line) | ↵ or Ctrl ↵ |
| Stop a running agent | ⌘. | Ctrl . |
| Command palette (search) | ⌘K | Ctrl K |
| Search, with the preview on | ⌘⇧F | Ctrl Shift F |
| Ask (in the palette) | ⇧↵ | Shift ↵ |

- Shortcuts act on whatever has focus: an open dialog first, then the focused card, bar or form. So ⌘↵ in an approval card and ⌘↵ in the Keep / Rewind bar never collide.
- In a chat, an empty message box passes ⌘↵, ⌥⌘↵ and ⌘⌫ on to the card that waits. With a message in it, or on its way, none of them answers a card: ⌘↵ sends the message. A card for something that goes out through an app (an email, a post) takes its keys only inside the card, and while its text is edited ⌘⌫ deletes text and never says Not now.
- A key that wasn't pressed for the card answers nothing: one held down, one an input method took, one from another field, a dialog, a menu or a link, and one within a second of a card showing up or being answered, or of a message leaving the box.
- A click in a chat, a task or a lead's group in the Inbox answers the card it was meant for. The second half of a double click answers nothing, since its first half may have put another card there, and a card for something that goes out through an app takes no click within a second of a card showing up or being answered.
- In the Inbox the next row opens by itself once one is answered. Its buttons and their keys answer it after a second, so a double click, or ⌘↵ pressed twice, never answers a row nobody has read. A row picked with J, K or a click answers at once.
- Shortcuts never bind page-wide implicitly. A button's shortcut works only inside a scope: dialogs, alert dialogs, sheets and cards are scopes, and any other panel, bar or form opts in with `ShortcutScope`. A page opts in by wrapping its main content in `<ShortcutScope page>`, which also takes keys while nothing has focus. Use one page scope per page.
- Cancel in an alert dialog shows Esc on its chip by default.
- The chip sits after the label with a 6px gap. It is 16px tall in 28px buttons and 14px in 24px buttons, with 4px side padding, 4px radius and Inter 11px medium.
- On filled buttons the chip is white at 18% with white text, in both themes. On outline, secondary, ghost and soft destructive buttons it is the hover gray (`#EDEDF0`) with muted text; in dark mode those chips are white at 12% with `#C2CADB` text.
- An approval card needs about 408px for its three buttons with chips; don't make it narrower.
- Mac shows symbols with no plus signs (`⌘↵`). Windows and Linux show `Ctrl ↵`. Esc is written as "Esc".

## Components and icons

- Use a shadcn component wherever one fits. Customize with variants, CSS variables and `className`, not one-off components.
- Icons are [Hugeicons](https://hugeicons.com) (`@hugeicons/react` with `@hugeicons/core-free-icons`), never Lucide, except the left bar's nine (below) and the otter face. Add `aria-hidden` to decorative icons.
- Ghost icon buttons (panel toolbars) use muted gray icons that turn ink on hover, on keyboard focus, and while open or pressed.
- Show the built-in agent with the otter face. Keep third-party agent logos distinct.
- In Plugins, show the service logo without a surrounding tile. Use the category or generic plug when the logo is unavailable.

### Left-bar icons

The activity bar uses Otterflo's own icons (Paper "Left bar icons · first pass", the "Ours" bar), drawn on a 24 grid with 1.5 round strokes, pebble corners and a quiet wave: Home (a house with a wave in its door), Inbox (a tall box, a low wave), Chats (a round bubble with dots), Design (a palette), Tasks (hanging columns), Routines (plays on repeat) and Plugins (a plug meeting its socket). Search (the handle floats off) and Apps (four tiles, one round) are drawn for the set and not in the bar: search is the ⌘K palette.

- The shapes are in `packages/ui/src/lib/activity-icons.ts`, in Hugeicons' format, so `HugeiconsIcon` draws them anywhere (the command palette uses them). `ActivityIcon` (`@otterflo/ui/components/activity-icon`) draws them with their weights.
- Regular (1.5) everywhere; Bold (2.1) at 16px. Dots are round caps at their own size, a little bigger at Bold.
- The open activity: the tile on the tint, the icon and its name in the tint foreground, and the icon's outline filled with 10% of its own color. Same weight and shape, so nothing moves.
- Order: Home, Inbox, Chats, Tasks, Designs, Routines, Plugins.

Base UI differs from the Radix-era shadcn:
- Links styled as buttons: put `cn(buttonVariants({ variant, size }))` on the link. Always wrap `buttonVariants` in `cn()`.
- There is no `asChild`; use `render={<Component />}`.
- Menu items use `onClick`. `DropdownMenuLabel` must sit inside a `DropdownMenuGroup`.
- `AlertDialogAction` does not close the dialog; close it from state.

### The command palette (search)

Search has no page: it is the ⌘K palette (`shell/command-palette.tsx`, `features/search/palette.tsx`), on every screen.

- **Two sizes.** Compact for quick-open: 560 wide, as tall as its rows. Large while an answer or a preview shows: up to 1000×720, the rows in a 46% column (360 to 480) and the preview filling the rest. The preview needs a window 960 wide; narrower, an answer still takes the large size without it.
- **Chips under the field:** Everything, Files, Chats and Tasks, a divider, then the team folder menu; 24px ghost buttons, the one that's on in the tint (same weight). The preview's button (the right-panel glyph) sits at the right in a wide window.
- **Rows** are 32 high; a result that matched inside adds a 12px gray line with the matched words in the text color. The Ask row ("Ask: …", ⇧↵) is first but takes ↵ only when the query reads like a question.
- **The answer** is a card above the rows: Otterflo with the otter face, the halftone sea while it works, a small gray number wherever it cites a source, the cited sources as chips under it, and Ask a follow-up.

## Shape and spacing

- Corner radius follows control height: 16–24px → 6px, 26–30px → 8px, 32–48px → 10px, 52px and up → 12px. A shape inside a container's corner is concentric (inner radius = outer radius − gap).
- Rows that stack edge to edge in a column take one step less: tree rows (26px) use 6px, activity-bar items (32px) use 8px.
- Gray surfaces (`--muted`, `--accent`) always carry a 1px border a step darker (`--border`, `#E5E6EB`). A person's chat message on `--subtle` is the one exception.
- Fields, selects and search boxes show focus with a darker border only, never a glow or ring.
- No focus rings or glows anywhere. Keyboard focus (`:focus-visible` only) makes a control one shade darker, like hover: filled controls use `#0F4BCB` (dark mode `#3D80FF`), outline buttons and fields darken their border to `#8A93A6`.

## File header

One bar above every open file (Paper "Otterflo — First Light", "File header (unified)"): in the editor panel, on the design canvas, on a task's page and on a project's Overview. The same slots in the same order for every kind of file; only the view names and the one action change. 40px high, 16px in from the pane's left edge for every kind (a page in Page view too).

- **Left:** the team folder's mark › its folders › the file's icon, its name and the Favorites star. When the trail doesn't fit, the middle folders fold into "…" (a menu of them) first. Then the name truncates while the team folder and the last folder stay readable; the last folder folds too only when the name would have less than about 16 characters. Each folder's name is cut at 160px.
- **Right, in this order:** who's here, Saved, the view switch, the kind's one action, Ask about this file (the AI chat icon), and ···. A slot with nothing to show takes no room.
- **The view switch** is the kit's segmented tabs at 24px (`TabsList size="sm"`), the file's first view on the left, which is how it opens: Page | Markdown, Task | Markdown, Table | CSV (or TSV), Design | HTML, Model | Code for a CAD model, Board | Schematic | BOM | Code for a circuit board, and View | Edit for plain text and code (the eye and the pencil; View is read only). Images, PDFs and files with no preview have none. ⇧⌘M flips pages, tasks and designs, and the switch's tooltip says so.
- **Saved** shows where the person can edit the file; a text file says it only in Edit, or while a save waits or failed.
- **The one action:** only designs have one, a secondary button at 24px: Open in Design for a design of artboards in Files, Export for a CAD model or a circuit board (whose Open in Design is in ···; see "CAD and PCB designs").
- **Buttons** are the 28px icon buttons with 16px icons.
- **···** has the same items for every file: Change icon, Copy link, Download, Version history; Rename, Move to…; Delete. What the person can't do is there and disabled. A kind's own items come first, above a separator: a design's Undo, Redo, New artboard and Zoom to fit, a page's Doc keys, a table's Table keys, a task's own on its page. Delete asks exactly as the tree's menu does.
- **Narrow** (beside a chat, under 640px, a container query on the bar): Saved is the check alone and Open in Design its arrow, each named in a tooltip.
- In code: `BreadcrumbView` and `FileBarControls` (`features/files/editor/file-bar.tsx`), `ViewSwitch` (`view-switch.tsx`), `FileMenu` (`file-menu.tsx`). `/dev/file-bar` shows every kind, light and dark, and narrow. A memory file's or a skill's bar is a row of its own under it.

## CAD and PCB designs

A design's `design.json` says what it is (contracts/design.md, "Kinds"): no `kind` (or `"ui"`) is a design of HTML artboards on the canvas; `"cad"` a CAD model (`model.js`, `params.json`); `"pcb"` a circuit board (`circuit.js`, `layout.json`). A kind this build doesn't know is kept as written and never opens as artboards.

- **The seam** (`features/design/kinds/registry.ts`): each kind registers a `DesignKind` from `kinds/<id>/register.ts` (loaded by `kinds/load-kinds.ts` with `import.meta.glob`, as the canvas's plug-ins are): its label and Hugeicons icon, its views (the first is how it opens), its `sourceFiles`, its `starter`, its `View`, and Export. The kind's folder is its own; the registry, KindView, the Code view and the sandbox are the seam's. `KIND_BASICS` holds each kind's label, short name and icon for the places that show them before the kind registers (New design, the Designs list, the tree).
- **Where it opens** (`kinds/open-design.tsx`, `AnyDesignView`): everywhere a design opens (Files beside the tree, Design full width, beside a chat), design.json is read first (`useDesignKind`, the same query by version the canvas and the covers use, so one read), then the canvas or `KindView`. A Skeleton shows for that moment.
- **KindView** (`kinds/kind-view.tsx`): the file header (see "File header") with the same slots in the same order: who's here, Saved, the view switch (the kind's views, then Code, as the kit's 24px segmented tabs; ⇧⌘M flips to Code and back), Export as the one action (a secondary 24px button; a menu when the kind has formats), Ask about this file, and ···, whose kind items are Open in Design in Files. Narrow (under 640px, beside a chat), Saved is the check, the views and Export their icons, named in tooltips, and the kind's View gets `narrow`.
- **The Code view** (`kinds/code-view.tsx`): a line tab per source file with its file icon, the text editor every text file uses (the system monospace), and, when the design doesn't build, its errors under the editor on Mist: the alert icon in the destructive color, the place (`model.js:12:5`, Inter, tabular numbers) and the message. Choosing one opens its file with the cursor on its line. A tab whose file has an error carries a 6px destructive dot. A kind this build doesn't know shows a line ("This design needs a newer version of Otterflo") and its text files, design.json last.
- **Saving** (`kinds/kind-files.ts`): every file saves as text files do, over the version it was read at. The Code view's edits wait 800ms (autosave); a View's `write` (a slider in params.json, a drag in layout.json) 250ms. Someone else's save over unsaved text is a conflict: a warning alert under the bar with Show theirs and Keep mine, as in the text editor.
- **Checks** are each kind's own, in a strip at the bottom of its View: one line with the counts by severity (each with its severity icon) and Locate; expanded, the full list, where choosing one highlights its spot and frames it. Nothing stands on the model or the board (no boxes, badges or marks): problems are listed, and shown on demand.
- **The sandbox** (`kinds/sandbox`): a design's code never runs in the app's origin or on our servers. In the browser it runs in a sandboxed iframe (`sandbox="allow-scripts"`, no `allow-same-origin`, so an opaque origin with no cookies, storage or app DOM) whose document's policy blocks every request (`default-src 'none'; connect-src 'none'`, with `'unsafe-eval'` and `'wasm-unsafe-eval'` for the runtimes, and `worker-src blob:`). The runtimes are bundled into it; the app fetches a kernel's `.wasm` and hands its bytes in; typed arrays cross as transferables. One sandbox per open design (`useKindRunner`); a run over 20 seconds is stopped and reported. Agents build the same files in their run's sandbox with `otterflo-cad` and `otterflo-pcb`.
- **Lists**: the tree, tabs, the bar and Favorites mark a CAD model with the cube and a circuit board with the chip, in the design color (`--file-design`), Hugeicons at the item size (`kinds/kind-icon.tsx`). The Designs page has kind tabs, All, UI & graphics, PCB and CAD with their counts (the ghost 24px buttons, the one on in the tint, as the search palette's chips), and each card's second line is its kind and its project or folder ("PCB · Field sensor v2"); a CAD model's or a circuit board's card shows its preview.png (see Previews), its mark at 40px on the gray until it has one, as Search's preview pane does (`kinds/kind-preview.tsx`). Design's side panel adds PCB designs and CAD models after All designs.
- **Previews** (`kinds/preview-refresh.ts`, `kinds/preview-picture.tsx`): a CAD model or a circuit board keeps `preview.png` at its top, 640 × 400 on a transparent background, drawn by the kind's runtime (its `preview` op, in the design's sandbox) or by the agent's CLI on each build. While someone who can edit has it open, KindView draws a new one about 3 seconds after the last change, once everything is saved, when the picture is missing or older than the sources (the kind's `sourceFiles`, and params.json when there is one): older by the tree's `updatedAt`, or, for the picture this tab drew, by its text. One drawing at a time; its own write is no change; a design that doesn't build or a save that fails changes nothing on screen, leaves one console line, and the same text isn't tried again. It saves with Export's write (`writeDesignFile`). Designs' cards, Search's preview pane, Files Home's tiles and a task's Designs show it object-contain, centered on their gray plate, read with the storage token as a `blob:` URL; the kind's mark while it loads and until there is one. Like a design's `index.html` it is Otterflo's, and the tree, Search and Home keep it inside its design.
- **New design**: + New design is a split button whose menu offers Design, CAD model and PCB. The dialog's switch (Design | CAD model | PCB, 24px segmented tabs) replaces the templates with the kind's mark and the files it starts with; the API writes them (`POST /v1/workspaces/:id/designs` with `kind`).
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
- **The canvas** is three.js on `bg-muted` (`bg-sidebar` in dark): an orthographic camera with Z up, orbit, pan and zoom toward the pointer, drawn only when something changes. Parts are lit by the sky and two lights that ride with the camera, so every side reads in light and dark; feature edges (over 24°) are a dark ink at half strength in both themes. A grid lies on the build plate in round steps (`--border`, major lines `--border-focus`), and only under a model.
- **Selection** is the primary blue (`--link` in dark): the body's feature edges at 2px, and its box's length, width and height as 1px dimension lines with extension lines, labels in Inter 11px medium with tabular figures, on a halo of the canvas's color. Measure's points, its dashed line and a located spot use the same blue; Measure's result is a popover chip ("42.10 mm", then X · Y · Z).
- **The top row** floats on the canvas, 12px in: the view select (Isometric, Front, Top, Right, Back, Bottom; "Custom view" once orbited), the display select drawn without its field (Shaded with edges, Shaded, Wireframe), then Measure (an outline icon button, the tint while on) and Fit. The view cube (52px faces, CSS 3D, sentence-case labels at 10px) sits under it at the right; the axis triad at the bottom left is the muted gray, as in the mock.
- **Checks** is a 36px strip: "Checks", the counts in their colors ("0 errors · 2 warnings", grays at zero), the first issue with its severity icon and Locate, and the chevron that opens every check (at most 176px, scrolling). With nothing to say it shows "No issues" with the success check. Locate frames the spot and rings it for four seconds; nothing about checks stays on the canvas.
- **States.** The first build is the plain spinner with "Building the model"; later builds keep the model and show a small spinner in the status line. A build error is a popover card (the alert icon in the destructive color, the message, "model.js, line 5", Open in Code when the seam offers it), centered, or under the top row over the last model that built, dimmed to 40%. An empty model.js shows the cube mark and "Nothing to show yet".
- **Narrow** (the seam's `narrow`, or the view under 860px): both panels fold behind 28px outline buttons at the top row's ends and float under it as cards (radius 10, a hairline, the popover shadow); Fit becomes its icon.
- `/dev/cad` shows the starter, a bracket, a knob with checks, a build error, narrow, empty, building and read only, light and dark, built by the CAD runtime in the page (development only).

### The PCB views

A circuit board's View (`kinds/pcb/`) is Board, Schematic and BOM over one build from the design's sandbox (`runner.run("evaluate")`); the View only draws the result and writes `layout.json` (through `@otterflo/pcb`'s layout edits, so the view, the router and agents write one format).

- **Board** (Paper "PCB · Board"): Layers and Components on the left (240px, on Mist), the canvas, then Design checks and the status bar under it, the inspector on the right (268px). Beside a chat, both panels fold behind 28px outline buttons at the canvas's top corners and open as popover cards over it.
- **The canvas** is SVG, so it stays sharp at any zoom; 100% is 10px to the millimeter. On the gray dot grid of Design's canvas: a dark solder-mask board (`#173B2F`), front copper in warm copper (`#D29A5A`, pads `#E5C489`), back copper in blue (`#5B8EE6`, pads `#8CB2F2`), plated holes and vias in gold, front silk near white and back silk gray, the outline pale gold and the ratsnest thin light blue (1px at any zoom). The same colors in light and dark: the board is a physical thing. The layers' swatches use them (`board/board-art.tsx`, `BOARD_COLORS`).
- **Tools**: a floating palette at the top left (Select, Route; the Design toolbar's look, 28px buttons with 16px icons, the one on in the tint), Route all and the zoom menu (Fit, Zoom in and out, 50%, 100%, 200%) at the top right. The board's width and height in millimeters and a 10 mm scale bar sit around it in Inter with tabular figures, in the muted text color.
- **Selection** on the board is a bright blue (`#3D7BFF`, lighter than the primary so it reads on the dark board): the part's courtyard outlined and tinted with white corner handles. A selected net lights its copper and its ratsnest and dims the rest to about a quarter. Nothing else stands on the board: Locate frames a check's spot and pulses a ring there for a moment.
- **Inspector**: a part's reference and value as the title (14px semibold) and its MPN under it; Placement (X, Y, rotation and side, Design's 24px inspector fields, rotate and flip as 28px ghost icon buttons in its title row); Component (footprint, pins, Placed in the success color or Unplaced, Open datasheet only with a link). A net: its kind, routing (pins, tracks with their length, vias, what's left to route) and its pins. Nothing selected: Board setup.
- **Design checks**: a strip under the canvas with "Design checks", the counts (errors in the destructive color, warnings in Caution's), Checking or Up to date and the chevron; then the first issue with its severity icon and Locate (a small link button with the arrow); then one muted line of facts ("1 more warning · 48 components · 126 nets · All connections routed"). Open, the whole list scrolls in its place.
- **Status bar**: the kit's `StatusBar` at 28px: the pointer's X and Y in millimeters, then the grid (a menu), the layer the Route tool draws on and Snap on or off, each a click away.
- **Schematic**: `@otterflo/pcb`'s generated sheet (`layoutSchematic`, then `drawSchematic`'s shapes, the same ones the CLI's renders draw) on a page in the background color over the canvas gray. Bodies and pins in the text color with the page's fill, wires teal (`#0F766E`, dark `#5EC4B6`), labels' flags muted, values and pin numbers muted, references and power names semibold. A selected part or net turns the primary color; other nets dim.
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
- The @ menu: Tasks (at most 4), then Files (at most 8), each under a 12px heading with its count. A row is 40px: a 20px icon, the name with the typed part in the primary color, and a muted 12px line (the task's ID and status; the file's folder).
- An agent's change waiting for review: see "Agents".
- The bar over a file, its breadcrumb included: see "File header".

## CAD models

A CAD model (a design with `"kind": "cad"`, `packages/cad`) looks the same in the Model view, in its exports and in the pictures agents draw with `otterflo-cad build --render`.

- **Space.** Millimeters and degrees. Z is up, the XY plane at z = 0 is the build plate, and the front is −Y. The isometric view looks from the front right, above, so the front, the right side and the top show.
- **Part colors.** A model gives each part a hex color; a part without one takes the next of eight quiet colors (`PART_PALETTE`, `packages/cad/src/color.ts`): Slate `#8C9BB0`, Sand `#C9A57F`, Sage `#86AA94`, Lilac `#AE93BA`, Clay `#D29A86`, Mist blue `#83A8C8`, Olive `#BDB37F` and Gray `#A3A3A3`. They read on white and on charcoal, and none is the agent blue, so selection and agents' marks (the primary) stand apart from any part.
- **Axes.** X red `#D14B4B`, Y green `#3E9A5A`, Z blue `#3B6FD9`, in the corner of every picture.
- **Pictures** (the CLI's `--render`, for agents to look at): orthographic; flat shading from two soft lights, with farther surfaces a little darker, so what shows through a hole reads as deeper; soft ink lines (`#2A2F3A` at 62%) where faces fold by more than 24°, where parts meet and around the outline; on a light ground (`#FBFBFC` to `#EEF0F3`, top to bottom) or transparent. 960 × 720 by default, drawn at twice the size and scaled down.
- **Numbers.** Sizes in millimeters with at most two decimals, volume in cm³, surface in cm², mass in grams from the part's material (`MATERIALS`, `packages/cad/src/materials.ts`, densities of solid parts). Numbers that change while someone drags a field use tabular figures.
- **Checks** use the shared severities: error (destructive), warning (Caution, with the triangle) and info (muted). They're listed, never drawn standing on the model; choosing one frames its point (contracts: CAD and PCB designers, section 5).

## Density

- Each fact appears once on a screen, and each screen has one main action.
- Detail lives behind menus, tabs and drawers.
- Status badges are for exceptions.
- Explain with icons and small diagrams, not sentences.
