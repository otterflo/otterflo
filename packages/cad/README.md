# @otterflo/cad

CAD models in Otterflo: parametric 3D parts that people and agents make together. A model is a folder (a design with `"kind": "cad"`); its shape is a JavaScript function, `model.js`, built by a mesh kernel. The Model view shows it in 3D with its parameters as fields, and the `otterflo-cad` CLI builds, checks, draws and exports it in an agent's sandbox.

This file is the reference for writing `model.js`: every function, its arguments and an example. `otterflo-cad docs` prints it.

```
Bracket/
  design.json     { "kind": "cad", "units": "mm" }
  model.js        the model: a function of { cad, params }
  params.json     named parameters; the Model view's fields write their values here
  preview.png     the picture on the model's card, kept by Otterflo (see "preview.png")
  exports/        STL, 3MF and GLB files written by Export (or otterflo-cad build --export)
```

## The CLI

```sh
otterflo-cad build <folder> [--render iso,front,top,right,back] [--out <dir>]
                            [--export stl,3mf,glb] [--json] [--size 960x720]
                            [--background light|transparent] [--timeout <seconds>]
                            [--no-preview]
otterflo-cad new <folder> [--name <name>]   # writes the starter model
otterflo-cad docs                           # prints this reference
```

`build` prints the model's size, volume and surface, then every check on its own line, and exits 1 on a build error or any error check (warnings and info alone exit 0):

```
Built Enclosure: 2 parts (Enclosure/Base, Enclosure/Lid)
size 86 × 54 × 26.5 mm · volume 35.62 cm³ · surface 338.05 cm² · 2,938 triangles · watertight
box from (-43, -27, 0) to (43, 27, 26.5) mm
warning Enclosure/Lid: A wall of "Enclosure/Lid" is 0.4 mm thick, under minWall (1.2 mm). (at 37.2, 20.7, 24.2)
preview: /workspace/Enclosure/preview.png
picture: /tmp/otterflo-cad-a1b2c3/enclosure-iso.png
```

A build error names the file, line and column: `error model.js:5:20: cylinder: unknown argument "length". Allowed: radius (or r), diameter (or d), height (or h), center, segments.`

- `--render` draws PNG pictures with Otterflo's own software renderer: `iso` (from the front right, above), `front`, `back`, `right`, `left`, `top` and `bottom`, orthographic, with an axis marker (X red, Y green, Z blue). They go to `--out`, or to a new temporary folder that's printed. Look at them after every change.
- `--export` writes the files to `--out`, or to the model's `exports/` folder.
- Whenever the model builds, error checks or not, `build` redraws the folder's `preview.png` and prints its path; `--no-preview` skips it.
- `--json` prints the same report as JSON: `{ ok, name, stats, parts, checks, logs, preview, renders, exports }`, or `{ ok: false, error }`.
- The model runs in its own thread; one that runs longer than `--timeout` (60 seconds by default, 0 for no limit) is stopped.

## preview.png

The picture on the model's card in Otterflo (Designs, Search): the assembled model from the `iso` view, 640 × 400, centered on a transparent ground so it reads on light and dark pages. It's Otterflo's file: don't edit it, it gets redrawn. It's drawn where the model's code already runs, never on a server: in the app's sandbox when someone who can edit opens the model after a change, and by `otterflo-cad build` whenever the model builds, error checks or not, so it shows the model as it is. A build that fails (a syntax error, a throw, a bad `params.json`) leaves the last picture as it was, as does a model with nothing to draw.

## model.js

```js
// A plate with four holes.
export default function model({ cad, params }) {
  const plate = cad.box({ size: [params.width, params.depth, 3], radius: 4 });
  const hole = cad.cylinder({ diameter: 4, height: 10, center: true });
  return plate.subtract(hole.gridPattern({ count: [2, 2], step: [params.width - 10, params.depth - 10], center: true }));
}
```

- **No imports.** The file is a module whose default export is the model; `import` and `import()` are refused. Everything comes in `{ cad, params }`. Helper functions and constants in the same file are fine.
- **Return** a solid, or a list of parts `[{ name, solid, color }]`. `name` is shown in the Components list (a `/` groups parts into an assembly: `"Enclosure/Lid"`); `color` is a CSS hex such as `"#8C9BB0"` (a quiet palette fills in when it's missing). Part names must differ. A list of plain solids is named `Part 1`, `Part 2`, ….
- **Units and axes.** Millimeters and degrees. Z is up; the XY plane at z = 0 is the build plate; the front is −Y, so the `front` view looks along +Y.
- **Placement.** Solids sit on the plate: centered on X and Y, from z = 0 up (`center: "xy"`). `center: true` centers all three axes; `center: false` puts the box's corner at the origin; any string of axes (`"x"`, `"xz"`) centers just those. Spheres and tori are centered on the origin. Sketches are centered on the origin.
- **Every method returns a new shape**; nothing changes in place. `a.subtract(b)` leaves `a` as it was.
- **Arguments are named**: one object per call. A wrong name says which are allowed; a missing or wrong value says what was expected. Round things take `radius` or `diameter` (or `r`, `d`), and heights `height` (or `h`).
- **`console.log`** works; its lines show under the build (`log: …`) and in the Model view.
- The model may be `async`, and the file's top level may `await`.
- Round shapes take at most 720 `segments`, and a pattern makes at most 2,000 copies.

## Solids

### cad.box
`cad.box({ size, center, radius, edges })` or `cad.box([x, y, z])` or `cad.box(size)`

| Argument | | |
|---|---|---|
| `size` | `[x, y, z]` or one number | required |
| `center` | `"xy"` (default), `true`, `false` or axes | see Placement |
| `radius` | number | rounds the four vertical edges |
| `edges` | `"vertical"` (default) or `"all"` | `"all"` rounds every edge and corner with `radius` |

```js
cad.box({ size: [60, 40, 20], radius: 4 });
cad.box({ size: 20, radius: 2, edges: "all", center: true });
```

### cad.cylinder
`cad.cylinder({ radius | diameter, height, center, segments })`, standing on the plate.

```js
cad.cylinder({ diameter: 8, height: 12 });
cad.cylinder({ r: 2, h: 30, center: true }); // a through-hole cutter
```

`segments` sets how many sides a round shape has (by default a side every 5 degrees, at least 0.6 mm long).

### cad.cone
`cad.cone({ radius | diameter, topRadius | topDiameter, height, center, segments })`: `radius` is the bottom; the top is 0 (a point) unless given.

```js
cad.cone({ diameter: 6.4, topDiameter: 3.2, height: 1.6 }); // a countersink cutter, upside down
```

### cad.sphere
`cad.sphere({ radius | diameter, center, segments })`, centered on the origin.

### cad.tube
`cad.tube({ radius | diameter, innerRadius | innerDiameter | wall, height, center, segments })`: a round tube standing on the plate. Give the inside one way: `innerRadius`, `innerDiameter` or `wall`.

```js
cad.tube({ diameter: 7, innerDiameter: 2.5, height: 10 }); // a screw boss
```

### cad.torus
`cad.torus({ radius, tube, segments })`: a ring lying on the XY plane, centered on the origin. `radius` is to the middle of the ring, `tube` the radius of its cross-section.

## Sketches

Sketches are flat shapes on the XY plane. Make one, shape it, then turn it into a solid with `extrude` or `revolve`.

| | | |
|---|---|---|
| `cad.rect({ size, center, radius })` | `size` `[w, h]` or one number; centered unless `center: false` (then its corner is at the origin); `radius` rounds the corners | `cad.rect({ size: [30, 20], radius: 3 })`, `cad.rect([30, 20])` |
| `cad.circle({ radius \| diameter, segments })` | centered | `cad.circle({ diameter: 10 })` |
| `cad.ellipse({ size })` | `size` `[w, h]`, centered | `cad.ellipse({ size: [30, 12] })` |
| `cad.polygon(points)` or `cad.polygon({ points })` | at least 3 `[x, y]` points, in either direction | `cad.polygon([[0, 0], [20, 0], [0, 10]])` |
| `cad.regularPolygon({ sides, radius \| diameter \| acrossFlats })` | `radius` to the corners, or `acrossFlats` between flat sides; a flat side at the bottom | `cad.regularPolygon({ sides: 6, acrossFlats: 5.5 })` (an M3 nut) |
| `cad.slot({ length, width })` | a slot with round ends along X, `length` end to end, centered | `cad.slot({ length: 12, width: 4 })` |

### Sketch methods

| | |
|---|---|
| `.extrude(height)` or `.extrude({ height, twist, scaleTop, center })` | pushes the sketch up along Z from z = 0; `center: true` centers it on z = 0; `twist` turns the top by degrees; `scaleTop` (number or `[x, y]`) scales the top, 0 to a point |
| `.revolve()` or `.revolve({ angle, segments })` | spins the sketch around its Y axis into a solid around Z: the sketch's x is the distance from the axis, its y the height. Keep it at x ≥ 0. `angle` up to 360 (default) |
| `.add(...sketches)`, `.union(...)`, `.subtract(...)`, `.intersect(...)` | booleans; lists are fine |
| `.translate(x, y)`, `.translate([x, y])`, `.translate({ x, y })`, `.move(...)` | |
| `.rotate(degrees)` | counterclockwise around the origin |
| `.scale(factor)` | a number or `[x, y]` |
| `.mirror("x")`, `.mirror("y")`, `.mirror([x, y])` | `"x"` flips x |
| `.offset(distance, { corners })` | grows (positive) or shrinks (negative) the outline; `corners` `"round"` (default), `"sharp"` or `"miter"` |
| `.hull()` | the convex hull |
| `.center()` | centers its box on the origin |
| `.linearPattern`, `.polarPattern`, `.gridPattern` | as for solids, in 2D (`step` is `[x, y]`; polar turns around the origin) |
| `.bounds()` | `{ min, max, size, center }`, each `[x, y]` |
| `.area()`, `.isEmpty()` | square millimeters |

```js
// A revolved knob profile: x is the radius, y the height.
const knob = cad.polygon([[0, 0], [16, 0], [16, 15], [13.5, 18], [0, 18]]).revolve();
// A plate outline with a window, extruded 3 mm.
const frame = cad.rect({ size: [60, 40], radius: 4 }).subtract(cad.rect({ size: [40, 20], radius: 2 })).extrude(3);
```

## Solid methods

| | |
|---|---|
| `.add(...solids)`, `.union(...)` | joins; lists are fine: `a.add(bosses)` |
| `.subtract(...solids)` | cuts every one away |
| `.intersect(...solids)` | keeps only what all share |
| `.translate(x, y, z)`, `.translate([x, y, z])`, `.translate({ z: 5 })`, `.move(...)` | |
| `.rotate(x, y, z)`, `.rotate([x, y, z])`, `.rotate({ z: 90 })` | degrees about X, then Y, then Z, around the origin |
| `.rotateX(degrees)`, `.rotateY(degrees)`, `.rotateZ(degrees)` | |
| `.scale(factor)` | a number or `[x, y, z]`, around the origin |
| `.mirror("x" \| "y" \| "z" \| [x, y, z])` | across the plane through the origin facing that axis: `"x"` flips x |
| `.hull()` | the convex hull |
| `.center(axes)` | moves its box's center to the origin, on `"xyz"` (default) or the axes given |
| `.onPlate()` | moves it up or down so its lowest point is at z = 0 |
| `.linearPattern({ count, step, center })` | `count` copies, each `step` `[x, y, z]` from the last, joined; `center: true` centers the row on the original |
| `.polarPattern({ count, angle, axis })` | `count` copies around an axis through the origin (`"z"` default, `"x"`, `"y"`) over `angle` degrees (360 default: evenly around; less: first and last at the ends) |
| `.gridPattern({ count, step, center })` | `count` `[columns, rows]` on the XY plane, `step` `[x, y]` |
| `.slice(z)` | the cross-section at height z, as a sketch |
| `.project()` | its outline seen from above, as a sketch |
| `.bounds()` | `{ min, max, size, center }`, each `[x, y, z]` |
| `.volume()`, `.area()`, `.isEmpty()` | cubic and square millimeters |

```js
const post = cad.cylinder({ diameter: 6, height: 20 });
const posts = post.translate(25, 0, 0).polarPattern({ count: 4 });
const vents = cad.slot({ length: 10, width: 2 }).rotate(90).extrude({ height: 10, center: true }).rotateX(90);
const row = vents.linearPattern({ count: 8, step: [4, 0, 0], center: true });
```

## Combining

`cad.union(...)`, `cad.subtract(first, ...cutters)` and `cad.intersect(...)` take solids or sketches (and lists of them). `cad.hull(...)` takes solids, sketches or points: `[x, y, z]` points make a solid, `[x, y]` points a sketch.

```js
const rounded = cad.hull(cad.sphere({ radius: 3 }), cad.sphere({ radius: 3 }).translate(40, 0, 0));
const wedge = cad.hull([0, 0, 0], [20, 0, 0], [0, 20, 0], [0, 0, 10]);
```

## params.json

```json
{
  "width": { "value": 86, "min": 40, "max": 200, "step": 1, "unit": "mm", "label": "Length" },
  "vents": { "value": true, "label": "Vent slots" },
  "layout": { "value": "assembled", "options": ["assembled", "print"], "label": "Layout" },
  "minWall": { "value": 1.2, "min": 0.4, "max": 3, "step": 0.1, "unit": "mm", "label": "Thinnest printable wall" }
}
```

- `model` gets each one's `value` as `params.<name>`: a number, `true`/`false`, or text. A bare value (`"width": 86`) works too.
- `min`, `max`, `step`, `unit` (`"mm"`, `"deg"` or `""`) and `label` shape the field in the Model view; `options` makes it a menu. Give every number a range: people drag them.
- Name parameters by what they mean, and label them the way a person would say it.
- `minWall` turns on the thin-wall check.

## Checks

Every build checks the result. The Model view lists them and frames each one's spot; the CLI prints them.

| Check | Severity |
|---|---|
| The model is empty, or a part is | error |
| A part isn't watertight (holes or loose edges) | error |
| Two parts overlap (by more than 0.01 mm³) | warning, at the overlap |
| A wall is thinner than `params.minWall` (when the model has one) | warning, at the thin spot |
| A part has a tiny separate piece (under 1 mm³) | info |
| The model is over 2 m across (are the units millimeters?) | warning |

## Exports

| Format | What's in it |
|---|---|
| STL | Every part's triangles in one binary file, millimeters: for slicers and most CAD tools |
| 3MF | One object per part with its name and color, millimeters, where the model put them: slicers open it as an assembly |
| GLB | Binary glTF: one mesh per part with its color, turned to Y up and meters, for viewers, slides and AR |

## For agents

1. Read `model.js` and `params.json`. Change the model with named parameters rather than magic numbers, and put the numbers people will want to change in `params.json` with a range.
2. Run `otterflo-cad build <folder> --render iso` (add `front`, `top` or `right` when proportions matter) and look at the pictures.
3. Fix every error. Fix warnings unless they're intended, and say so when they are.
4. For a part that's printed, keep walls at least `minWall` and lay it flat on the plate.

## In code

```ts
import { ops, KERNEL_WASM } from "@otterflo/cad/runtime";
const result = await ops.evaluate({ files: { "model.js": text, "params.json": params } }, { log: console.log, assets: { [KERNEL_WASM]: wasmBytes } });
const file = await ops.export({ files, format: "3mf", name: "Bracket" }, ctx); // { name: "bracket.3mf", bytes }
const picture = await ops.preview({ files }, ctx); // { png, width: 640, height: 400 }, for preview.png
```

- `evaluate({ files, params? })` returns a `CadResult` (`src/types.ts`): `{ ok: true, parts: [{ name, color, mesh: { positions, indices } }], stats: { bbox, volume, area, triangles, watertight }, checks, logs }` or `{ ok: false, error: { message, file, line, column }, logs }`. `params` overrides params.json's values without saving them (a field being dragged); `checks: false` skips the checks for a quicker rebuild.
- `export({ files, format, name?, params? })` returns `{ name, bytes }`.
- `preview({ files, params?, width?, height? })` returns `{ png, width, height }`: preview.png's picture (640 × 400 unless asked, whole pixels from 16 to 2048). It skips the checks. A model that doesn't build rejects with a `ModelBuildError`: `evaluate`'s error on `.error` and as its own fields (`message`, `file`, `line`, `column`), so they reach the app through the sandbox; an empty model rejects too. No node APIs: it runs in the sandbox's worker (PNG compression by `CompressionStream`, or the package's own deflate).
- In a browser the kernel can't fetch its own WebAssembly: pass its bytes as `assets[KERNEL_WASM]`. `@otterflo/cad/wasm-url` exports its URL for Vite builds. On Node it reads the file itself.
- `@otterflo/cad` exports the types, `starterFiles(name)`, the materials (`MATERIALS`, `massGrams`, `partMaterial`), `parseParams` and `writeParamValues`, the exporters, `PREVIEW_FILE` (`"preview.png"`) and `SAMPLES` (from `@otterflo/cad/samples`). `@otterflo/cad/starter` is `starterFiles` alone, without the kernel, for the product API.

## Development

| What | Command |
|---|---|
| Tests | `pnpm --filter @otterflo/cad test` |
| Type check | `pnpm --filter @otterflo/cad check-types` |
| The CLI and the starter's Node build (`dist/cli.js`, `dist/manifold.wasm`, `dist/README.md`, `dist/starter.js`) | `pnpm --filter @otterflo/cad build` |

The CLI is one file; it runs with Node 22 or later from wherever `dist/` is copied. The kernel (manifold-3d, Apache-2.0) and the parser that reads `model.js` (acorn, MIT) are bundled into it and into the web app, so the package has no runtime dependencies; `dist/THIRD_PARTY_LICENSES` carries their licenses.

MIT licensed (`LICENSE`).
