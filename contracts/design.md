# Design

Designs are files in Files that people and agents lay out on a canvas, the way Paper works: artboards of HTML and CSS, a layers panel, an inspector, the workspace's brand kit, live data from its sources, comments, and export. The boards are W105 to W112 in the "Web app · Design" page of the design file.

Decided on 2026-11-25:

- A design is a file in Files and opens full width. There is no Design activity of its own.
- On disk a design is a `.design` folder of HTML artboards and a JSON manifest.
- Live co-editing comes later. Until then, agents' edits wait for Keep or Rewind, like their edits to any file.
- Any agent can design through the MCP design tools below, which are modeled on Paper's own MCP.

## The format

A design is a folder whose name ends in `.design` (any case), such as `/Marketing/Spring launch/social-posts.design`:

```
social-posts.design/
  design.json              the manifest
  artboards/
    k3f9x2ab.html          one artboard per file
    p0q1r2cd.html
  assets/
    logo.svg               images the artboards use
    acme-mark.png
```

A `.design` folder without `design.json` still opens, as an empty manifest. The first change writes one.

### design.json

```json
{
  "format": 1,
  "order": ["k3f9x2ab", "p0q1r2cd"],
  "brandKit": "/General/Company/brand",
  "template": "social-posts",
  "bindings": {
    "rv7k2m": {
      "source": "3f0c…",
      "sql": "select plan, sum(amount) as revenue from invoices where quarter = '2026-Q4' group by plan",
      "shape": "bars",
      "fields": { "label": "plan", "value": "revenue" },
      "format": { "style": "currency", "currency": "USD", "compact": true },
      "refresh": "hourly",
      "title": "Q4 revenue by plan"
    }
  }
}
```

- `order` lists artboard ids in the order the Artboards panel shows them. Artboards it doesn't list come after, by name. Ids with no file are skipped. A manifest write that is lost or stale never loses an artboard.
- `brandKit` is the folder of the brand kit this design uses. When it is missing or null, the default is `/General/Company/brand` ("The brand kit").
- `template` is the template the design started from, if any.
- `bindings` is described under "Live data".
- Unknown keys are kept as they are on every write. The file is at most 256 KB.

### Artboards

Each artboard is one UTF-8 file, `artboards/<id>.html`, at most 1 MiB, holding exactly one root element:

```html
<div data-artboard data-oid="k3f9x2ab" data-name="Instagram post" data-preset="instagram-post" data-x="0" data-y="0" style="width: 1080px; height: 1080px; display: flex; flex-direction: column; gap: 24px; padding: 80px; background: var(--brand-primary);">
  <img data-oid="a1b2c3" data-name="Logo" src="../assets/logo.svg" alt="Acme" style="width: 160px;">
  <h1 data-oid="d4e5f6" data-name="Headline" style="font-family: var(--brand-font-display); font-size: 96px; line-height: 100px; color: #FFFFFF;">Plans that grow with you.</h1>
  <div data-oid="g7h8i9" data-name="Revenue" data-bind="rv7k2m" style="height: 240px;"></div>
</div>
```

- The root is a `div` with `data-artboard`. Its `data-oid` is the artboard's id (8 characters, `[a-z0-9]`), the same as the file name. Anything outside the root is dropped, a second root too. HTML with no root at all (an empty file, a page written by hand) is read as if it were inside a new root, so nothing is lost.
- `data-x` and `data-y` are whole numbers: the artboard's top-left corner on the canvas, in canvas pixels.
- The artboard's size is the root's `width` and `height` in px. `height: auto` means it hugs its content and is measured when shown.
- `data-preset` names the preset size an artboard was made from (`instagram-post`, "Templates"). The size check in "Design requests" compares against it.
- A design holds at most 100 artboards, and an artboard at most 5,000 elements.

### Element ids and names

- Every element has a `data-oid` unique within its artboard: 6 characters, `[a-z0-9]`. Ids are stable: edits never change them, so people, agents, comments and bindings can all point at an element by its id.
- An element that arrives without an id (written by hand, by `write_file` or through sync) gets one the next time the design tools or the web app save that artboard. Until then the web app gives it a temporary one.
- `data-name` is the layer's name in the Layers panel. Without one, the panel shows a name made from the element: its first words for text, "Image", "Frame" and so on.

### Layer kinds

Kinds are read from the element, never stored. `parseArtboard` reports them:

| Kind | Element |
|---|---|
| `artboard` | The root |
| `text` | An element whose children are only text and inline elements (`span`, `strong`, `em`, `b`, `i`, `u`, `s`, `small`, `sup`, `sub`, `br`) |
| `image` | `img` |
| `vector` | `svg` |
| `frame` | Any other element with children. The inspector calls a `display: flex` or `grid` frame "auto layout" |
| `shape` | Any other element without children |

### Assets

Images an artboard shows live in `assets/` and are referenced as `../assets/<name>`, relative to the artboard file, so an artboard opened from a synced folder still finds them. Names are 1 to 128 characters of letters, digits, spaces, `.`, `_` and `-`. They can't contain `/` or `..`. Types: PNG, JPEG, GIF, WebP and SVG, each at most 20 MiB. An SVG is only ever shown through `img` or `url()`, where it can't run script.

## What an artboard may hold

Artboard HTML comes from people, agents, sync clients and uploads, so nothing that reads an artboard trusts it. `sanitizeArtboard(html)` in `@otterflo/design` keeps only what's on these lists:

- **Elements dropped with everything inside them:** `script`, `style`, `iframe`, `frame`, `frameset`, `object`, `embed`, `link`, `meta`, `base`, `form`, `input`, `textarea`, `select`, `option`, `video`, `audio`, `source`, `track`, `canvas`, `template`, `slot`, `noscript`, `portal`, `math`, and in SVG `foreignObject`, `use`, `image`, `animate`, `animateMotion`, `animateTransform`, `set`, `script`, `style`. HTML comments are dropped.
- **Elements kept:** `div`, `span`, `p`, `h1` to `h6`, `strong`, `em`, `b`, `i`, `u`, `s`, `small`, `sup`, `sub`, `br`, `hr`, `ul`, `ol`, `li`, `img`, `figure`, `figcaption`, `section`, `header`, `footer`, `main`, `article`, `aside`, `nav`, `blockquote`, `button`, `label`, `table`, `thead`, `tbody`, `tr`, `th`, `td`, and in SVG `svg`, `g`, `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon`, `text`, `tspan`, `defs`, `linearGradient`, `radialGradient`, `stop`, `clipPath`, `mask`, `title`. Any other element, `a` included, is replaced by its children.
- **Attributes kept:**
  - On every element: `data-oid`, `data-name` and `style`.
  - On the root only: `data-artboard`, `data-preset`, `data-x` and `data-y`.
  - `data-bind` on any element but the root.
  - `src` and `alt` on `img`.
  - `width` and `height` on `img` and `svg`.
  - `colspan` and `rowspan` on `th` and `td`.
  - SVG: `id` (`[A-Za-z][A-Za-z0-9_-]{0,63}`) and the presentation attributes: `viewBox`, `xmlns`, `d`, `fill`, `fill-rule`, `fill-opacity`, `stroke`, `stroke-width`, `stroke-linecap`, `stroke-linejoin`, `stroke-dasharray`, `stroke-opacity`, `clip-rule`, `clip-path`, `mask`, `cx`, `cy`, `r`, `rx`, `ry`, `x`, `y`, `x1`, `y1`, `x2`, `y2`, `points`, `transform`, `opacity`, `offset`, `stop-color`, `stop-opacity`, `gradientUnits`, `gradientTransform`, `preserveAspectRatio`, `font-size`, `font-family`, `font-weight`, `text-anchor`, `dominant-baseline`.
  - Everything else is dropped: every `on*`, `href`, `xlink:href`, `srcset`, `class`, `id` outside SVG, and so on.
- **URLs.** `src` and `url(…)` in styles may only be `../assets/<name>` (`assets/<name>` is rewritten to that). SVG paint and reference attributes (`fill`, `stroke`, `clip-path`, `mask`) may also be `url(#id)`. Anything else is dropped: `http:`, `https:`, `//`, `data:`, `blob:`, `file:`, `javascript:`.
- **Styles.** Each declaration is checked on its own:
  - Its property must be on the package's allowlist: layout, box, flex, grid, position, typography, color, background, border, radius, shadow, opacity, transform, filter, overflow, `object-fit`, `z-index`, `visibility`, text and list properties.
  - `position` may only be `static`, `relative` or `absolute`.
  - Custom properties (`--x: …`) are dropped. `var()` may only name `--brand-*`.
  - A declaration is also dropped when its value holds a backslash, `expression(`, `javascript:`, `@import`, `image-set(`, `element(`, or a `url(` that breaks the URL rule.
- `sanitizeArtboard` answers `{ html, removed }`, where `removed` lists what it took out (`{ what: "element" | "attribute" | "style" | "url", name, oid? }`), so the design tools can tell the agent. `name` is the element's tag, the attribute's name, the style property, or for `url` the URL itself. The HTML comes back serialized the stable way (see "Editing"), with an id on every element.
- An element without a valid id gets one made from where it sits and the artboard's id, so reading the same file again names it the same way until it is saved.

Where it runs:

- The web app runs it on every artboard before showing it.
- The renderer runs it before every screenshot and export.
- The design tools run it on everything they write.
- A file can still arrive unsanitized through sync, `write_file` or an upload. That's fine, because every reader sanitizes.

## Showing a design

- The web app draws each artboard into its own shadow root, from sanitized HTML. The shadow root keeps the app's styles and the artboard's styles apart. The sanitizer is what keeps script out: no script, handler or outside URL survives it, and the app's CSP backs it up.
- The app adds a stylesheet of its own to each shadow root: a reset and the brand kit's CSS variables.
- The kit's font files are loaded with the storage token and added to the page's document as `FontFace` objects from `blob:` URLs while the design is open. Browsers ignore `@font-face` inside a shadow root. The app's CSP must allow `blob:` in `font-src` for this to work in production.
- `../assets/<name>` is fetched with the storage token and swapped for a `blob:` URL when shown, never in the file.
- A bound element (`data-bind`) shows its binding's values for the person looking ("Live data"). In the file it holds only a placeholder.

## The brand kit

The brand kit is a folder, `/General/Company/brand` unless a design's `brandKit` names another. Onboarding already writes the logo and `colors.md` there (`contracts/onboarding.md`). The kit's own file is `tokens.json`:

```json
{
  "format": 1,
  "name": "Acme",
  "colors": [
    { "id": "indigo-600", "name": "Indigo 600", "value": "#4338CA", "role": "primary" },
    { "id": "green-500", "name": "Green 500", "value": "#34D399", "role": "accent" },
    { "id": "ink-900", "name": "Ink 900", "value": "#14142B", "role": "text" },
    { "id": "white", "name": "White", "value": "#FFFFFF", "role": "background" }
  ],
  "fonts": [
    { "id": "display", "name": "Display", "family": "Fraunces", "weight": 600, "sizes": [96, 64, 40], "files": ["fonts/Fraunces-SemiBold.woff2"] },
    { "id": "body", "name": "Body", "family": "DM Sans", "weight": 400, "sizes": [24, 18, 14], "files": ["fonts/DMSans-Regular.woff2"] }
  ],
  "radii": [
    { "id": "small", "name": "Small", "value": 8 },
    { "id": "card", "name": "Card", "value": 24 },
    { "id": "pill", "name": "Pill", "value": 9999 }
  ],
  "logos": ["logo.png", "logos/mark.svg"]
}
```

- **Ids** are 1 to 40 characters of `[a-z0-9-]`. `role` is one of `primary`, `accent`, `text`, `background` or `muted`, or absent. `files` and `logos` are paths inside the kit folder.
- **CSS variables.** `brandCss(kit)` makes:
  - `--brand-color-<id>`, `--brand-font-<id>` (the family with a generic fallback) and `--brand-radius-<id>`;
  - for each role, `--brand-<role>` (for example `--brand-primary`);
  - `--brand-font-display` and `--brand-font-body` when those ids exist.

  Templates use the role variables, so they work with any kit.
- **Voice.** `brand.md` in the kit folder holds the voice. Agents read it. The kit view (W107) lists the bullets under its `## Do`, `## Don't`, `## Say` and `## Avoid` headings.
- **Checks warn, and never block.** `checkBrand(artboard, kit)` answers warnings:
  - `off-brand-color`: a color that is neither a kit color (after normalizing to `#RRGGBB`) nor a `--brand-*` variable. Plain white, black and transparent are fine.
  - `off-brand-font`: a font family that isn't one of the kit's.

  Each warning is `{ kind, oid, value, suggestion }`, where `suggestion` is the nearest kit color or the kit font for that text's role, as the variable to use (`var(--brand-primary)`, `var(--brand-color-green-500)`, `var(--brand-font-display)`). Without a kit there are no checks. A color inside `var()` (a fallback) counts as the variable.
- **When `tokens.json` is missing.** Onboarding writes `tokens.json` next to `colors.md` from the colors it found, the first as `primary` and the rest without a role. Each color is named from its hue and lightness ("Green 700", "Gray 200", "White"), its id is the slug of its name (`green-700`; a repeated name gets " 2"), and its value is `#RRGGBB`. `name` is the workspace's short name, `logos` lists the logo it wrote (`logo.png`), and `fonts` and `radii` are empty (`contracts/onboarding.md`, "Company"). A workspace made before that has none: the kit view offers to make one from `colors.md`.

## Editing

Every change to an artboard, a person's or an agent's, is a list of operations applied by `applyOps` in `@otterflo/design`. Operations name elements by `data-oid`, so the same list can be applied again on a newer version of the file.

```ts
type DesignOp =
  | { op: "insert"; parent: string; index?: number; html: string }   // index: default the end
  | { op: "replace"; oid: string; html: string }
  | { op: "styles"; oid: string; styles: Record<string, string | null> } // null removes the property
  | { op: "text"; oid: string; text: string }
  | { op: "attrs"; oid: string; attrs: { name?: string | null; bind?: string | null; x?: number; y?: number; preset?: string | null; alt?: string; src?: string } }
  | { op: "delete"; oids: string[] }
  | { op: "move"; oids: string[]; parent: string; index?: number }
  | { op: "duplicate"; oids: string[] };                                // each copy goes right after its original

applyOps(html: string, ops: DesignOp[]): {
  html: string;          // sanitized and serialized
  created: string[];     // oids of new elements, in order
  missing: string[];     // oids the ops named that weren't there (those ops were skipped)
  removed: Removal[];    // what the sanitizer took out of the new HTML
};
```

- New HTML is sanitized and given fresh oids. An oid that already exists elsewhere in the artboard is replaced.
- The root can't be deleted, moved, replaced or duplicated by `applyOps`: those are artboard actions (deleting or copying its file).
- **Serializing** is stable, so diffs stay small and an agent can edit a synced artboard by hand:
  - attributes go in a fixed order: `data-artboard`, `data-oid`, `data-name`, `data-preset`, `data-x`, `data-y`, `data-bind`, the others alphabetically, `style` last;
  - declarations are written `prop: value;` in their own order;
  - an element whose children are all elements puts each on its own line, indented two spaces;
  - an element holding text stays on one line.

  `serialize(parse(serialize(x)))` equals `serialize(x)`.

### Saving and conflicts

- **The web app.** Each artboard saves through the editor's autosave (800 ms, `baseVersion`), as other files do. When a newer version arrives from someone else, the app reloads that artboard and applies its unsaved operations again on top. Operations whose element is gone are dropped, with a note ("1 change didn't apply: the layer was deleted"). Undo and redo work per artboard.
- **The design tools.** They read the latest version, apply the operations and write with `baseVersion`. On a conflict they read again and apply again, up to 3 times, then answer a tool error.
- **`design.json`.** Writes merge: `order` takes the writer's order, adding ids it didn't know; `bindings` merge by id.

### Keep and Rewind

An agent's changes to a design are the versions of its files written by an agent since the person last reviewed each file (`contracts/product-api.md`, "File reviews"). The bar at the bottom of the canvas (W106) counts the new and changed artboards. Its arrows step through them.

- **Keep** records `kept` for each changed file.
- **Rewind**:
  - restores each changed file to the version before the agent's first unreviewed one;
  - deletes (softly) the artboards the agent created;
  - records `rewound`.
- Files are reviewed one at a time. A rewind that fails partway leaves the rest unreviewed and shows them.

## Agents: the design tools

Every design tool takes `path`, the workspace path of the `.design` folder. Most take `artboard`: its id, or its name (any case) when only one artboard has that name. Element ids are `oid`s. A task run reaches only the designs in its task's team folder, through the same storage token as its file tools (`contracts/product-api.md`, "MCP server").

| Tool | Input | Result | Group |
|---|---|---|---|
| `design_create` | `{ path, template? }` | `{ path, artboards }`. The folder, its manifest and the template's artboards | design |
| `design_get_info` | `{ path }` | Artboards (id, name, preset, x, y, width, height, element count, version), the brand kit (folder, colors with their variables and values, fonts, radii, logos, and whether `brand.md` exists), bindings (id, source name, shape, fields; never values) and assets (name, size) | read |
| `design_get_layers` | `{ path, artboard, oid?, depth? }` | A compact layer tree: oid, kind, name, and the first 60 characters of text | read |
| `design_get_html` | `{ path, artboard, oid? }` | The HTML of the artboard, or of one element, as stored (sanitized) | read |
| `design_screenshot` | `{ path, artboard, oid?, scale? }` | A PNG of the artboard or one element. `scale` is 0.25 to 2 (default 1), with the longest side capped at 2,048 px. Bound elements show as placeholders, never values | read |
| `design_create_artboard` | `{ path, name, width, height, x?, y?, preset?, html? }` | `{ artboard, created, removed }`. Without `x` and `y` it goes 120 px to the right of the rightmost artboard | design |
| `design_write_html` | `{ path, artboard, html, parent?, index?, replace? }` | `{ created, removed, brand }`. Inserts into `parent` (default the root) at `index` (default the end), or replaces the element `replace` | design |
| `design_update_styles` | `{ path, artboard, updates: [{ oid, styles }] }` | `{ updated, missing, removed, brand }` | design |
| `design_set_text` | `{ path, artboard, oid, text }` | `{ updated }` | design |
| `design_rename_nodes` | `{ path, artboard, names: { [oid]: name } }` | `{ updated, missing }` | design |
| `design_move_nodes` | `{ path, artboard, oids, parent, index? }` | `{ moved, missing }` | design |
| `design_duplicate_nodes` | `{ path, artboard, oids }` | `{ created }`. The root's oid copies the whole artboard into a new one beside it | design |
| `design_delete_nodes` | `{ path, artboard, oids }` | `{ deleted, missing }`. The root's oid deletes the artboard | design |
| `design_add_asset` | `{ path, name, from? \| svg? \| base64? }` | `{ src }` (`../assets/<name>`). `from` copies a workspace file, `svg` takes SVG markup, `base64` takes bytes. A name in use gets " 2" | design |
| `design_check` | `{ path, artboard? }` | Brand warnings, preset size mismatches and what the sanitizer would remove | read |
| `design_bind_data` | `{ path, artboard, oid, source, sql, shape, fields, format?, refresh?, title? }` | `{ binding, columns, rows }`: column names and a row count, never values. `refresh` defaults to `hourly`. A binding the element had before is removed once no element uses it | design |
| `design_unbind` | `{ path, artboard, oid }` | `{ unbound, binding? }`. The binding leaves `design.json` once no element uses it | design |
| `list_comments` | `{ path, status? }` | The file's comment threads ("Comments") | read |
| `add_comment` | `{ path, text, artboard?, oid? }` | `{ comment }` | design |
| `reply_comment` | `{ comment, text }` | `{ comment }` | design |
| `resolve_comment` | `{ comment }` | `{ resolved }` | design |

- **Tool groups.** The `design` tools are in a new tool-rules group, `design` ("Edit designs"), Allowed by default (`write_file` asks by default; these don't): Keep and Rewind are the safety net. Every tool in the group is Allowed by default (`ALLOW_BY_DEFAULT` in `tool-catalog.ts`). The `read` tools join the existing `read` group.
- **Writes** go through `applyOps` and answer what the sanitizer removed and the brand warnings, so the agent can fix them.
- **No values reach the model.** Screenshots and HTML never carry live values. `design_bind_data` checks its query by running it as the run's person and answers only column names and a row count. That's why it isn't under `query_source`'s Ask rule.
- **Writes are recorded** as "<agent> for <person>", like every MCP write.
- **What agents are told.** The tool descriptions say:
  - read `design_get_info` and the kit first;
  - style with the `--brand-*` variables;
  - one visual group per `design_write_html`;
  - check the work with `design_screenshot`.

## Agent activity

While an agent works in a design, the people who have it open see it (W106): an orange banner with Stop, the layer it is setting, and its cursor.

- Each design tool call by an agent publishes `{ type: "design.activity", designNodeId, artboard, oids, tool, status: "started" | "done" | "failed", agent: { id, name }, person: { id, name }, runId, at }`: `started` before its write, `done` after, with the new oids. Reads publish too. `failed` adds `error`, what the agent was told. `design_create` publishes only `done`, once the design exists.
- Events published by the API carry an `id`, sent as the event's `id:`, so a stream never sends one twice. Each goes out as an SSE event named by its `type`.
- `GET /v1/workspaces/:id/designs/:nodeId/activity` is a `text/event-stream` of the design's events: activity, comments ("Comments") and `{ type: "design.changed", nodeIds }` when the design tools change its files. Every other change, a person's included, arrives through the storage service's change feed, as for any file.
  - On connect it replays the last 2 minutes, at most 20 events, then streams. A heartbeat comment goes every 15 s. Only events published through the design module (`DesignEventsService.publish`) are kept for the replay; anything else published on the channel is relayed live only.
  - The caller must be able to see the design: `404` otherwise.
  - The events travel on the Redis channel `design:<workspaceId>:<nodeId>`.
- The banner shows while the run is running and its last event is under 30 s old. Stop cancels the run (`contracts/agent-runs.md`).
- People's own presence ("3 here") and live cursors come with co-editing, later.

## Screenshots and export

A small internal service, `apps/design-renderer`, draws artboards with headless Chromium (`playwright-core`, in Playwright's image, pinned to the same version). It is reached only from the API, on the compose network. It is never routed through nginx, and its network has no way out.

- JavaScript is off. Every request the page makes is refused, except the assets and fonts sent with the call, which are served from memory.
- There is one browser, with a new context for each call. A call times out after 30 s. At most 4 render at once and 32 wait; past that the service answers `503`.
- The renderer sanitizes again before drawing.
- **Auth.** Each call carries `Authorization: Bearer <token>`: an HS256 JWT (`iss` `otterflo-api`, `aud` `otterflo-design-renderer`, living at most 2 minutes) signed with the key BLAKE3 `derive_key("otterflo-design-renderer 2026-11-25 render calls", service token)`, the way download links derive theirs (`contracts/access-token.md`). The API derives it from `STORAGE_SERVICE_TOKEN`; the renderer is given only the key (`RENDERER_KEY`), never the token. Anything else is `401`.
- `POST /render`:
  - body: `{ artboards: [{ id, html, width, height, oid? }], assets: { [name]: base64 }, fonts: [{ family, weight, style, base64 }], css, format: "png" | "jpeg" | "pdf", scale, maxSide?, page? }`. `height` null is `height: auto`, measured. `oid` draws that element of the artboard only. `maxSide` lowers the scale so an image's longest side fits. `page` prints one artboard across pages, for documents (`contracts/documents.md`, "The renderer's paged PDFs");
  - answers `200 { images: [{ id, width, height, base64 }] }` (sizes in pixels) for `png` and `jpeg`, or `200 application/pdf`: one PDF with a page per artboard at its size, its page count in `X-Otterflo-Pages`;
  - takes a body of at most 64 MiB (`413`). A call out of shape, or an `oid` the artboard lacks, is `400`; past 30 s it is `504`.
  - `GET /health` answers `{ ok, active, waiting }`.

`POST /v1/workspaces/:id/designs/:nodeId/export` takes `{ artboards?: [id], format: "png" | "jpg" | "svg" | "pdf" | "slides", scale?: 1 | 2 | 3, saveTo?: folder path }`:

- **Without `saveTo`:** `200` and the file, as an attachment with `no-store`. That is one image, a PDF, a `.pptx`, or a zip of images (`<design name>.zip`).
- **With `saveTo`:** `201 { files: [{ path, nodeId }] }`, written as the caller. Names are `<artboard name>.<ext>`, with `@2x` or `@3x` before the extension at those scales, and " 2" when the name is taken.
- **Formats:**
  - `svg`: an SVG holding the artboard's sanitized HTML in a `foreignObject`, with its assets and fonts inlined. It is made without the renderer.
  - `slides`: a `.pptx`, one artboard per 16:9 slide, drawn as an image, fitted and centered.
  - `pdf`: one page per artboard.
- **Live values.** Exports draw live values as the caller sees them, masked where they are masked for the caller. Anyone who can open the export sees those values. The export dialog says so.
- **Limits:** at most 50 artboards and 100 MiB out. The caller must be able to see the design, and for `saveTo` write to the folder.
- **In the browser alone:** Present (⌥P) and Copy as HTML, with no server call.
- **Sharing** (W110) copies the design's address. The people who can open it are the people who can open its folder. Public pages at `{slug}.otterflo.app` come later.

## Live data

A binding ties an element to a query on a data source (W108). The file holds the query, never the values.

- **The binding.** `bindings[id]` in `design.json` holds:
  - `source`: the source's id;
  - `sql`: one `SELECT`, held to the rules of `contracts/data-sources.md`, "Masking";
  - `shape`: `value` (the first row's `value` field), `bars`, `line` or `table`;
  - `fields`: `{ label?, value }`, column names;
  - `format`: `{ style: "number" | "currency" | "percent", currency?, compact?, digits? }`;
  - `refresh`: `manual`, `hourly` or `daily` (a binding stored without one reads as `manual`);
  - `title`.

  Binding ids are 6 characters, `[a-z0-9]`. One binding can feed several elements, through `data-bind`.
- **Drawing.** `renderBinding(binding, result)` in `@otterflo/design` draws the shape as HTML with inline styles and brand variables, so the canvas, screenshots and exports look the same. With no result yet it draws a placeholder. For masked values it draws the mask's dots and a "Hidden for you" chip.
- **`POST /v1/workspaces/:id/designs/:nodeId/data`** takes `{ bindings?: [id], refresh?: boolean, viewAs?: userId }` and answers `{ results: [{ id, status, columns: [{ name, access }], rows, refreshedAt, ms, error? }], audiences }`.
  - Each binding's query runs with the caller as the asker, through the same path as `query_source`: the column check, masks and audiences.
  - `status` is `ok`, or `masked` when a column it shows is masked for the caller. It is `hidden` when the query is refused for the caller: a hidden column or table, a masked column used other than as it is (in a function, a filter, a sort…), or a source they can't query ("Hidden for you"). The source's catalog tells a hidden column from one that doesn't exist, which is an `error`. Anything else is `error`, with the message, as is a query that doesn't return the binding's `fields`.
  - `rows` holds at most 200, each an object by column name. Masked values come masked. `columns[].access` is `visible` or `masked`; `refreshedAt` is when the query ran (a cached result keeps its time).
  - The query rules are always the viewer's, never those of the person who made the design.
- **Caching.** Results are kept in Redis per source, query and the asker's audience (the column levels the runner is sent) until the binding's refresh interval passes. `manual` results are kept until a refresh, at most 30 days. Only `ok` and `masked` results are kept, sealed with a key derived from `BETTER_AUTH_SECRET`, as the runner's replies are. `refresh: true` runs the query again, at most once a minute per binding and audience.
- **Preview as.** `viewAs` is for owners and admins only, and names a member: `403` for anyone else, `404` for someone who isn't one. Each column gets the stricter of the caller's access and that person's, so a preview never shows the caller more than they can see themselves. The query runs as that person's audience (under `enforcement: "database"`, their database role), held to the stricter levels. A source either of them can't query is `hidden`.
- **Who sees values.** `audiences` lists, for each binding whose source the caller can query, `{ binding, source: { id, name }, audiences: [{ id, name, members, access, columns: [{ table, name, access }], yours, previewing }] }`: the source's audiences (most permissive first, then the default one, `id` null), how many members who can query the source each holds, and how each sees the source columns the query names (`access` is `hidden` when one of them is hidden). The columns are read from the query's words against the source's catalog, so a column named in two tables counts in both; the runner's check stays what decides.

## Comments

People and agents can comment on a design, pinned to an artboard or a layer (W109). Comments belong to the file, so the same model can serve other files later: the API takes comments on any file, and on a `.design` folder; other folders answer `400`. Built in `apps/api/src/comments` (table `file_comments`, migration `1795413300100`).

- **A comment** is `{ id, nodeId, parentId, anchor, body, author: { id, name }, agent: { id, name } | null, mentions, resolvedAt, resolvedBy, chatId, createdAt, editedAt }`.
  - `anchor` is `{ artboard, oid?, x, y }`: the pin's position in px, relative to the element's top-left corner (the artboard's when there is no `oid`), rounded to 0.01. It is null for a comment on the whole file. Pins go on root comments on designs only (`400` otherwise). `artboard` is an artboard id (8 characters) and `oid` a layer's (6); the API checks their form, not that they exist, since a pin can outlive its layer.
  - Replies have a `parentId` and no `anchor`. A reply to a reply goes on its thread's root. Resolving is done on the root comment (`400` on a reply).
  - A body is at most 4,000 characters of plain text, trimmed. Mentions are written `<@user:ID>` and `<@agent:ID>` in the body and listed in `mentions` as `{ type: "user" | "agent", id, name }`, in order, each once, at most 20. People must be members of the workspace, agents must be in the agent registry: `400` otherwise.
  - `author.id` is null once the account is deleted. `agent` is the agent that wrote it for the person (an MCP client, a run's agent, or `api-key` for a script). `resolvedBy` is `{ id, name }` or null.
  - `chatId` is the chat this comment's agent mention started; on a root, the chat the thread's latest agent mention started (so the thread links to it). Otherwise null.
- **Who.** Anyone who can see the file now reads, writes and resolves its comments: the API asks the storage service with a token minted as the caller, as `PUT /v1/workspaces/:id/file-reviews/:nodeId` does. A file they can't see, and a comment on one, answer `404`, as do people outside the workspace. Authors edit and delete their own (`403` for anyone else). Deleting a root comment deletes its thread.
- **Endpoints:**

  | Method and path | Body | Returns |
  |---|---|---|
  | `GET /v1/workspaces/:id/files/:nodeId/comments?status=open\|resolved\|all` | | `200 { threads: [{ root, replies }], counts: { open, resolved } }`, latest activity first (a new reply, an edit or resolving moves a thread up), replies oldest first, at most 1,000 threads. Default `open`. `counts` covers every thread on the file |
  | `POST /v1/workspaces/:id/files/:nodeId/comments` | `{ body, anchor?, parentId? }` | `201` Comment |
  | `PATCH /v1/comments/:commentId` | `{ body?, resolved? }` | `200` Comment. `resolved: false` reopens. A change that changes nothing changes nothing |
  | `DELETE /v1/comments/:commentId` | | `204` |

- **Live updates.** A new, edited, resolved, reopened or deleted comment on a design publishes `{ type: "design.comment", commentId, threadId, action, at }` on the design's activity stream (the Redis channel `design:<workspaceId>:<nodeId>`). `action` is `created`, `edited`, `resolved`, `reopened` or `deleted`; `threadId` is the root comment's id (the comment's own for a root). Comments on other files publish nothing.
- **Asking an agent.** Mentioning an agent starts a chat run for the commenter with that agent: the first agent the comment mentions, one run per comment.
  - It goes through the chats service as a chat message naming the agent does: a new chat of the commenter's, titled "Comment on <file name>", with the prompt as their message, on the workspace's default model and mode. Every rule a chat run follows holds (the agent on and available, the highest mode, role caps, budgets, approvals), and whatever would stop that message stops the comment: it answers that error (`400`, `403`, `409`, …) and nothing is saved.
  - The prompt tells the agent the design's path, the artboard and layer ids, the comment (quoted, mentions written "@Name") and up to 10 earlier comments of the thread, and asks it to make the change, check it with `design_screenshot` and answer with `reply_comment` on the thread. On a file that isn't a design, it asks for the change in the file.
  - Comments written through the MCP tools list their mentions but start no run, so agents can't start each other.
  - Editing a comment to add a mention starts nothing.
- **MCP.** `list_comments`, `add_comment`, `reply_comment` and `resolve_comment`, in the tools table above. They act as the run's person (or the key's owner) and agent, and resolve `path` and comment ids with the same storage token as the file tools: a task run reaches comments in its task's team folder only, and a run kept to one folder comments in it only. `add_comment`'s pin is at the layer's corner (`x: 0, y: 0`); its `artboard` takes an id, or a name (any case) when only one artboard has it, resolved as the design tools resolve them. `resolve_comment` on a reply resolves its thread. `list_comments` is in the `read` group; the other three are in `design`, Allowed by default.

## Design requests

A design request is a task in Work that tracks a design (W111, W109).

- **Two new task keys.** Task front matter takes two optional keys, both in the task shapes, in `create_task` and `update_task`, and in `contracts/tasks-api.md`:
  - `reviewer` (`user:<id>`): who approves. REST also takes `"me"`; a reviewer is a member of the workspace;
  - `design`: the workspace path of a `.design` folder.

  A value the file gives that can't be read is shown from the file's last good read, with an error in plain words, like any task field (`contracts/tasks-api.md`, "Files that don't read cleanly").
- **The New design dialog** (W111) makes the design. It can also:
  - make the task, labeled `design`, with the reviewer;
  - assign it to an agent with "fill it from" files.

  It uses the existing task and chat endpoints.
- **Checks.** `GET /v1/workspaces/:id/designs/:nodeId/checks` answers `{ brand: { kit, warnings, byArtboard }, sizes: { ok, total, mismatches: [{ artboard, name, preset, expected, actual }] }, comments: { open, resolved } }`. These are the task page's "Before you approve" rows. Built in `apps/api/src/design-review`.
  - The design is read as the caller (`404` when it isn't a design they can see), with the design's brand kit.
  - `brand.kit` is `{ folder, found, problem }`: without a kit the caller can read there are no brand checks. `brand.warnings` counts `checkBrand`'s warnings over every artboard; `byArtboard` lists every artboard in the Artboards panel's order as `{ artboard, name, warnings }`.
  - `sizes` counts the artboards made from a preset `PRESETS` knows (`total`) and those that still have its size (`ok`). `expected` and `actual` are `{ width, height }` in px; a height that hugs its content (`null`) matches any, as in `design_check`.
  - `comments` counts the design's open and resolved threads ("Comments").
- **Approve and Request changes.** Approve sets the task to `done`. Request changes sets it to `in_progress` with a comment. When the task has a reviewer, only the reviewer sees these buttons. Without one, anyone who can edit the task does.

## Making a design

`POST /v1/workspaces/:id/designs` takes `{ folder, name, template? }`. It writes `<name>.design` (with `.design` added when missing) as the caller, with its manifest and the template's artboards, and answers `201 { nodeId, path, artboards: [{ id, name, preset, width, height, x, y, nodeId }] }`. A name in use answers `409`; a folder that doesn't exist (or that the caller can't see) `404`; an unknown template `400`. Without a template the design has no artboards yet. When the kit has a logo, it is copied into the design's `assets/` for the templates' logo slot. `design_create` does the same for agents, and makes missing folders, as `write_file` does.

Templates live in `@otterflo/design` (`TEMPLATES`) and use the role variables:

| Template | Artboards (preset: width × height) |
|---|---|
| `social-posts` | `instagram-post` 1080 × 1080, `linkedin-post` 1200 × 627, `story` 1080 × 1920 |
| `one-pager` | `letter` 1275 × 1650, with a live data placeholder |
| `slide-deck` | `slide-title` 1920 × 1080, `slide-content` 1920 × 1080 |
| `ad-set` | `banner` 728 × 90, `square` 300 × 250, `skyscraper` 160 × 600 |
| `email-header` | `email-header-light` 600 × 200, `email-header-dark` 600 × 200 |
| `blank` | `blank` 1080 × 1080 |

## In Files

- The tree shows a `.design` folder as one item, with the design icon and no chevron. Opening it opens the design full width. Its files stay out of the tree, but sync clients and the MCP file tools see them.
- Renaming keeps the `.design` ending. Moving, copying and deleting act on the whole folder.
- The design's address is the folder's file address (`contracts/web-addresses.md`). Search shows the design for matches inside it.
- New › Design (⌥⌘D) opens the New design dialog.

## `@otterflo/design`

The shared package. The API runs it on Node and the web app in the browser, so it ships compiled ESM with its types. Its parsing uses `parse5`, so both sides parse the same way.

| Export | What |
|---|---|
| `sanitizeArtboard(html, options?)` | `{ html, removed }`. `options.id` gives the root that id whatever the file says (pass the file name's); `options.ids` is `"stable"` (default) or `"fresh"` (random ids for elements without one, for HTML about to be saved) |
| `parseArtboard(html, options?)` | Sanitizes, then a tree with oid, kind, name, label (what the Layers panel shows), styles and children, plus the root's id, name, preset, x, y, width and height (null when not px) and the element count. Same options |
| `serializeArtboard(tree)`, `serializeNode(node)` | Stable HTML. The root's attributes come from the tree's `id`, `name`, `preset`, `x` and `y` |
| `applyOps(html, ops, options?)` | `{ html, created, missing, removed }`. Throws `DesignOpError` for an operation on the root that is an artboard action. `applyOpsToTree(tree, ops)` does the same from a tree |
| `newId(length)` | Ids for artboards (8), elements (6) and bindings (6) |
| `parseManifest(text)`, `serializeManifest(manifest)`, `mergeManifest(base, mine, ancestor?)` | The manifest, read forgivingly (a binding without `refresh` reads as `manual`); merging for writes. With `ancestor`, the manifest `mine` was made from, what the writer removed stays removed |
| `parseTokens(text)`, `brandCss(kit, { fontUrl? })`, `checkBrand(artboard, kit)` | The brand kit. `parseTokens` answers null for text that isn't a JSON object and leaves out entries that aren't valid; `brandCss` writes `@font-face` rules for the files `fontUrl` gives a URL for; `checkBrand` takes a tree or HTML |
| `renderBinding(binding, result)`, `fillBindings(html, bindings, results)` | Live data as HTML; an artboard with its bound elements drawn (placeholders without results) |
| `TEMPLATES`, `PRESETS`, `makeTemplate(id, kit)`, `makeArtboard(preset, options)` | Templates and preset sizes. `makeTemplate` answers `{ artboards: [{ id, name, preset, width, height, html }], assets: [{ name, kitFile }] }`: the kit files to copy into `assets/` (its first logo) |
| `isDesignName`, `isAssetName`, `assetUrl`, `checkDeclaration` and the limits (`MAX_ARTBOARDS`, `MAX_ARTBOARD_ELEMENTS`, `MAX_ARTBOARD_BYTES`, `MAX_MANIFEST_BYTES`, `MAX_ASSET_BYTES`, `DEFAULT_BRAND_KIT`) | The rules above, for callers that check before writing |

Types: `DesignManifest`, `Binding`, `BindingResult`, `DesignOp`, `Removal`, `ParsedArtboard`, `ParsedNode`, `ParsedText`, `ParsedChild`, `LayerKind`, `BrandKit`, `BrandWarning`, `Template`, `TemplateArtboard`, `MadeTemplate`, `Preset` and `ApplyOpsResult`.

- **Built and consumed.** `pnpm --filter @otterflo/design build` compiles `src/` to `dist/` (ESM, `.d.ts`). The API (Node, `nest build`) imports the build through the package's `exports`; the web app (Vite, its type checks and its tests) reads `src/index.ts` through an alias. In Docker the `deps` service builds it, and the `app` container rebuilds it on change (`tsc --watch`, the `design` pm2 process).

## Later

- Live co-editing: presence, cursors and edits without Keep or Rewind.
- Public pages at `{slug}.otterflo.app`, and per-file sharing roles such as "Can comment".
- Mentioning people in comments, with an Inbox item.
- Components and variants, a design's own styles (`<style>` and classes), video and animation.
- Placeholders for artboards an agent plans but hasn't made yet.
- Editable text in the `.pptx` export, and Open in Paper.
