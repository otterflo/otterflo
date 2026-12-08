# Design system

The product UI is built from [shadcn/ui](https://ui.shadcn.com) components (style `base-nova`, on Base UI) with the Otterflo theme. The components live in `packages/ui`; the web app and, later, the desktop app use the same ones.

## Color

Indigo is the main color of the product. The four Spectrum colors appear together only in brand moments (the app icon, posters, the sign-in page art).

| Role | Value | Use |
|---|---|---|
| Primary | `#4A12E0` indigo | Buttons, links, the selected tab, focus outlines on cells. 8.6:1 on white, so it is safe for text |
| Primary foreground | `#FFFFFF` | Text on indigo |
| Tint | `#F0ECFE` | Selected rows (file tree, lists) with indigo text |
| Agent | `#EA580C` orange | The dot and wand for agent activity, and agents' outlines and cursors on a design (3.6:1 on white). An agent working now is the halftone sea, in indigo (below) |
| Agent tint | `#FFF3EA` | Background of content an agent changed |
| Agent text | `#C2410C` | Text about agent activity (5.2:1 on white, 4.75:1 on the agent tint) |
| Ink | `#0E0F12` | Headings and primary text |
| Neutral base | shadcn `neutral` | Everything else: backgrounds, borders, muted text |
| Sidebar | `#FAFAFA` | Explorer and side panels |

Status colors: destructive `#C10007` (red-700, readable on white and on its own light tint), green `#15803D`, and yellow `#A16207` for warnings. A warning always carries a warning-triangle icon, so it never reads as agent orange.

### Dark mode

Dark mode keeps the same roles with calmer colors, and no pink:

| Role | Value | Use |
|---|---|---|
| Background, sidebar, card, popover | `#191A1B`, `#121314`, `#202123`, `#242527` | Near-black ground; panels step up in lightness |
| Primary | `#5437EB` with white text (6.7:1) | Filled buttons and controls stay a saturated indigo |
| Primary hover and focus | `#685EF7` | Clearly lighter, so keyboard focus is visible (white text 4.6:1) |
| Link | `#9BABFD` (8.0:1) | Links, the selected tab and indigo text |
| Tint | `#212538` with `#A4BBFF` text | Selected rows |
| Agent | `#FF8A3D` orange | Dots, wands and agent text |
| Agent tint | `#2B2019` | Barely there, on content an agent changed |
| Destructive | `#FA695C` | Warm red for text and icons (5.3:1 in dialogs); redder than the agent orange and never pink |

### The halftone sea

The halftone sea (`HalftoneSea` in `packages/ui`) is Otterflo's mark for "an agent is working", here, now, and it means nothing else:

- One meaning only: never a texture, a divider, a background or a loader for data.
- Small and contained, never behind text: `glyph` (16×12) in an icon's slot, `row` (22×12) beside 12px text, `icon` (22×16) on the activity bar, `header` (34×18) in a header or banner, `frame` (64×28) beside an artboard's name on the design canvas.
- Indigo while working, the same indigo in every color theme, light and dark (`--sea`: `#4A12E0`, dark `#A4BBFF`; themes never set it), so the signal looks the same everywhere. Flat and gray when done. Words that sit with a working sea in a strip, chip or status line are in the tint foreground (indigo in Otterflo's own theme, the theme's selection color in another); step titles in a list stay ink.
- A run at work with nothing more exact to say shows its otter word instead of "Working" ("Paddling", "Paddling for 42s · $0.04"): one of 32, picked from the run's id, so everyone watching sees the same word (`apps/web/src/features/chats/working-words.ts`). Labels that say more stay: "Thinking", a step's name, "Waiting for you", "Worked for 1m 12s". Screen readers hear "Working".
- A run waiting for the person keeps its sea, and its words turn amber (the warning color). The Running item's one badge is amber then.
- The tide rises with progress only where the steps are known.
- Under reduced motion it is one still frame; the words carry the state.

Loading data, saving and uploads keep the plain spinner (`Spinner variant="current"`). On a design, layers an agent writes show as an indigo dot screen (`--sea-build`: `#4A12E0`, dark `#5437EB`, in every color theme), then resolve through a growing dot mask (render-time only; exports and Present never show it).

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

Folders and files look different at a glance, as in a code editor. A folder is blue with a light fill (`--folder`, `--folder-fill`); a project's folder, a repo's folder and a `tasks` folder take the same blue, and only the folder outline fills. Each file kind has its own color, which wins over the color around it: sheets green, PDFs red, images, video and audio pink, code teal, designs violet. Pages, text and other files stay gray. In a tree's selected row the icons take the selection's color, and a folder fills with its tint. `FileIcon`, `FolderIcon`, `DesignIcon` and `NodeIcon` draw this; `fileIconColor` says each kind's color.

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

A person picks a color theme in Settings › Account › Appearance (or "Use the … theme" in the command palette), apart from Light, Dark or System. Both choices are per device. Every theme has a light and a dark side; Otterflo's own indigo look is the default.

| Theme | Feel | Accent, light / dark | Folders, light / dark |
|---|---|---|---|
| Otterflo | Indigo, the brand | `#4A12E0` / `#5437EB` | `#2F7FD8` / `#6AAEF0` |
| Kelp | Sea green | `#0D7356` / `#0B7358` | `#1F8A66` / `#5CC9A0` |
| Riverbed | Slate and river blue | `#1F56D6` / `#2459D6` | `#2D6CCC` / `#7AA8F5` |
| Sandbar | Warm paper and plum | `#7B2D57` / `#9A3B6E` | `#9A4F76` / `#DC94B8` |
| Pebble | Graphite | `#171717` / `#EDEDED` | `#3D3D3D` / `#CFCFCF` |

- **What a theme changes:** surfaces, text, borders, the accent (buttons, links, focus), the selection tint, and the file icons' colors. Each file kind keeps a color of its own within the theme's palette, so the kinds still tell apart.
- **What stays in every theme:** agent orange, the halftone sea's indigo, success, warning and destructive, the team colors and the brand blend. These colors mean something, so a theme never moves them.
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
| Title bar, 17–23px | Whole-pixel cut, no mouth |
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

Selection never changes weight. A selected row, tab, menu item or activity shows it with color and its background (indigo text on the tint, or a check); its text keeps the weight it has when not selected, so nothing shifts when the selection moves.

## Sizes and density

The product UI is dense, like a code editor, so the space goes to content. Marketing pages use their own, larger scale.

### Web and desktop

| Role | Size |
|---|---|
| Body, table and tree text | 13px, line height 18px |
| Long-form reading text: agent answers in chat, document bodies in previews | 13px, line height 20px |
| Secondary text and metadata | 12px, line height 16px |
| Badges, keyboard hints, tiny labels | 11px, line height 14px |
| Panel and section titles | 13px semibold |
| Dialog titles | 15px semibold |
| Settings page titles | 18px semibold |
| Sign-in and onboarding headings | 20–22px semibold |
| Document headings in previews | H1 20px, H2 15px, H3 13px semibold |

| Control | Height | Label | Radius |
|---|---|---|---|
| Button, default | 28px | 13px medium, 10px side padding | 8px |
| Button, small | 24px | 12px medium, 8px side padding | 6px |
| Button, large (sign-in and onboarding only) | 32px | 13px medium | 10px |
| Icon button | 28px (16px icon), small 24px (14px icon) | | 8px, small 6px |
| Input and select in the app | 28px | 13px | 8px |
| Input in forms (settings, sign-in) | 32px | 13px | 10px |
| File tree row | 26px, 14–16px icons | 13px | 6px |
| Table and list row | 34–36px | 13px | |
| Title bar | 38px | | |
| Tab bar | 32px | | |
| Status bar | 22px | 12px | |
| Activity bar | 44px wide, 32px items, 18px icons | | 8px |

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
| Command palette | ⌘K | Ctrl K |

- Shortcuts act on whatever has focus: an open dialog first, then the focused card, bar or form. So ⌘↵ in an approval card and ⌘↵ in the Keep / Rewind bar never collide.
- Shortcuts never bind page-wide implicitly. A button's shortcut works only inside a scope: dialogs, alert dialogs, sheets and cards are scopes, and any other panel, bar or form opts in with `ShortcutScope`. A page opts in by wrapping its main content in `<ShortcutScope page>`, which also takes keys while nothing has focus. Use one page scope per page.
- Cancel in an alert dialog shows Esc on its chip by default.
- The chip sits after the label with a 6px gap. It is 16px tall in 28px buttons and 14px in 24px buttons, with 4px side padding, 4px radius and Inter 11px medium.
- On filled buttons the chip is white at 18% with white text, in both themes. On outline, secondary, ghost and soft destructive buttons it is `#F0F0F3` with muted text; in dark mode those chips are white at 12% with `#C4C4C9` text (6.9:1).
- An approval card needs about 408px for its three buttons with chips; don't make it narrower.
- Mac shows symbols with no plus signs (`⌘↵`). Windows and Linux show `Ctrl ↵`. Esc is written as "Esc".

## Components and icons

- Use a shadcn component wherever one fits. Customize with variants, CSS variables and `className`, not one-off components.
- Icons are [Hugeicons](https://hugeicons.com) (`@hugeicons/react` with `@hugeicons/core-free-icons`), never Lucide. Add `aria-hidden` to decorative icons.
- Ghost icon buttons (panel toolbars) use muted gray icons that turn ink on hover, on keyboard focus, and while open or pressed.
- AI agents are shown with a magic wand with sparkles, never a robot.
- Third-party tools (GitHub, Postgres, Google Drive…) are shown with their real logos on a rounded tile in the brand's color.

Base UI differs from the Radix-era shadcn:
- Links styled as buttons: put `cn(buttonVariants({ variant, size }))` on the link. Always wrap `buttonVariants` in `cn()`.
- There is no `asChild`; use `render={<Component />}`.
- Menu items use `onClick`. `DropdownMenuLabel` must sit inside a `DropdownMenuGroup`.
- `AlertDialogAction` does not close the dialog; close it from state.

## Shape and spacing

- Corner radius follows control height: 16–24px → 6px, 26–30px → 8px, 32–48px → 10px, 52px and up → 12px. A shape inside a container's corner is concentric (inner radius = outer radius − gap).
- Rows that stack edge to edge in a column take one step less: tree rows (26px) use 6px, activity-bar items (32px) use 8px.
- Gray surfaces (`#F5F5F7`) always carry a 1px border a step darker (`#E8E8EC`).
- Fields, selects and search boxes show focus with a darker border only, never a glow or ring.
- No focus rings or glows anywhere. Keyboard focus (`:focus-visible` only) makes a control one shade darker, like hover: filled controls use `#3F00CB` (dark mode `#685EF7`), outline buttons and fields darken their border to `#8E8E96`.

## Density

- Each fact appears once on a screen, and each screen has one main action.
- Detail lives behind menus, tabs and drawers.
- Status badges are for exceptions.
- Explain with icons and small diagrams, not sentences.
