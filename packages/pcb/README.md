# @otterflo/pcb

Circuit boards in Otterflo's Design. A PCB is a design folder whose `design.json` says `"kind": "pcb"`:

```
Sensor board/
  design.json     { "kind": "pcb", "units": "mm" }
  circuit.js      parts and nets: the file an agent writes
  layout.json     the board, its rules, where each part sits, tracks and vias: drags and the router write here
  fab/            written by Export: Gerbers, drill files, bom.csv, positions.csv and a zip of them
  preview.png     the picture on the design's card: Otterflo's, redrawn by builds (below)
```

This package builds one: it runs `circuit.js` into a netlist, places it with `layout.json`, checks it (ERC and DRC), routes it, and writes the fab files. The same code runs in the design's sandbox in the browser and in an agent's sandbox through the `otterflo-pcb` CLI. MIT-licensed.

Units are millimeters. The board's origin is its bottom left corner, +y is up, and rotations are degrees counterclockwise.

## Agent workflow

1. Write the circuit in `circuit.js`: parts with footprints, then nets.
2. Place every part in `layout.json`'s `placements`, inside the board's outline, with room between them.
3. Build, route and look:

   ```sh
   otterflo-pcb build "Sensor board" --route --render board,schematic
   ```

   It prints the stats, then every check on a line of its own, routes what isn't routed (writing the tracks into `layout.json`) and writes PNGs to a temporary folder it names. Open the images.
4. Fix every `error` line and build again. Errors are what would make a bad board: unplaced parts, copper too close, unrouted connections. Warnings are worth reading.
5. When the build prints `checks: 0 errors`, write the fab files: `otterflo-pcb build "Sensor board" --export fab`.

When you move parts after routing, `--reroute` removes the tracks and vias that aren't locked and routes everything again.

A circuit, start to finish:

```js
export default function circuit({ pcb, params }) {
  const U1 = pcb.part({
    ref: "U1",
    footprint: "SOIC-8",
    value: "NE555",
    mpn: "NE555DR",
    pins: { 1: "GND", 2: "TRIG", 3: "OUT", 4: "RESET", 5: "CTRL", 6: "THR", 7: "DIS", 8: "VCC" },
  });
  const R1 = pcb.part({ ref: "R1", footprint: "R_0805", value: "1k" });
  const D1 = pcb.part({ ref: "D1", footprint: "LED_0805", value: "Red" });
  const J1 = pcb.part({ ref: "J1", footprint: "PinHeader_1x02_2.54", pins: ["VCC", "GND"] });

  pcb.net("VCC", [J1.pin("VCC"), U1.pin("VCC"), U1.pin("RESET")]);
  pcb.net("GND", [J1.pin("GND"), U1.pin("GND"), D1.pin("K")]);
  pcb.connect(U1.pin("OUT"), R1.pin(1));
  pcb.connect(R1.pin(2), D1.pin("A"));
}
```

```json
{
  "board": { "outline": { "width": 30, "height": 20, "cornerRadius": 1.5 }, "layers": 2, "thickness": 1.6 },
  "rules": { "clearance": 0.2, "trackWidth": 0.25 },
  "placements": {
    "J1": { "x": 4, "y": 10 },
    "U1": { "x": 15, "y": 10 },
    "R1": { "x": 22, "y": 6, "rotation": 90 },
    "D1": { "x": 22, "y": 14, "rotation": 90 }
  },
  "tracks": [],
  "vias": []
}
```

## The circuit API

`circuit.js` is a JavaScript module with no imports. Its default export is a function that receives `{ pcb, params }` and builds the circuit with `pcb`. `params` holds `params.json`'s values when the design has one (`{ "name": value }` or `{ "name": { "value": … } }`), else `{}`. `console.log` works; its lines are printed by the CLI and kept in the build's logs. The function must not be async.

### `pcb.part(options)` → part

| Option | | |
|---|---|---|
| `footprint` | required | A name from the library below, such as `"R_0805"` or `"QFN-32"` |
| `ref` | | The reference designator, such as `"R1"`. Left out, the next free one for the footprint: R, C, L, D, U, J, H or TP |
| `value` | | `"10k"`, `"100nF"`, `"NE555"`: on the BOM |
| `mpn` | | The manufacturer's part number: on the BOM |
| `pins` | | Pin names: `{ 1: "VDD", 2: "GND" }` by number, or `["VDD", "GND"]` in order |
| `description`, `datasheet` | | Shown in the inspector; `datasheet` is a URL |
| `dnp` | | Do not populate: off the BOM and pick-and-place. Mounting holes and test points are `dnp` unless you say `false` |

A part has:

- `part.pin(id)`: a pin by number (`1`, `"1"`) or name (`"VCC"`, case-insensitive; `"EP"` for a QFN's exposed pad).
- `part.pinsNamed(name)`: every pin with that name, for parts with several (`U1.pinsNamed("GND")`).
- `part.pins`: pins by number and name, `U1.pins.VCC`, `U1.pins[8]`.
- `part.ref`, `part.footprint`, `part.value`, `part.mpn`.

### Nets

- `pcb.net(name, pins?)` makes or finds a net by name and puts the pins on it. Returns the net, whose `connect(...pins)` adds more.
- `pcb.power(name, pins?)` is a net marked as power. Names that read as power are power anyway: `GND`, `AGND`, `VCC`, `VDD`, `VBUS`, `VIN`, `3V3`, `+5V`, `1V8`, `-12V` and the like.
- `pcb.connect(...items)` joins pins and nets. A string is a net's name: `pcb.connect("GND", C1.pin(2), C2.pin(2))`. Pins joined without a name get one, `Net-R1-2` (the first pin's).
- Lists may nest: `pcb.net("GND", [U1.pinsNamed("GND"), C1.pin(2)])`.
- `pcb.footprints()` lists the library's names.

### Mistakes

Each stops the build with a message that says what is allowed, and the line in `circuit.js`:

- `Unknown footprint "R0805" for R1. Close names: R_0805, R_0603, …`
- `R1 has no pin "3". Its pins: 1, 2` (named pins list as `1 GND, 2 TRIG, …`)
- `pcb.part: unknown option "resistance". Allowed: ref, footprint, value, mpn, pins, description, datasheet, dnp`
- `circuit.js can't import other files or packages (line 2)`
- Syntax errors name the line: `Syntax error: missing ) after argument list (line 4)`

## Footprints

Our own, generated from parameters. Land patterns follow the IPC-7351 equations at the nominal density (rounded rectangle pads, courtyards 0.25mm beyond the pads and body, 0.5mm for through-hole). Pin 1 is at the top left and pins count counterclockwise seen from the top, as the packages number them. Each footprint has its pads, a courtyard, a body outline, silkscreen with a pin 1 mark, and its reference designator. `otterflo-pcb footprints` lists them.

| Names | Parameters | Pins |
|---|---|---|
| `R_<size>`, `C_<size>`, `L_<size>` | size: `0402`, `0603`, `0805`, `1206` | 1 left, 2 right |
| `LED_<size>`, `D_<size>` | size: `0402`, `0603`, `0805`, `1206` | 1 `K` (cathode, marked on the silk), 2 `A` (anode) |
| `SOT-23` | 0.95mm pitch | 1 and 2 on the left, 3 on the right |
| `SOT-23-5`, `SOT-23-6` | 0.95mm pitch | 1–3 down the left, 4–5 (or 4–6) up the right |
| `SOIC-8`, `SOIC-14`, `SOIC-16` | 1.27mm pitch, 3.9mm body | down the left, up the right |
| `TSSOP-14`, `TSSOP-16`, `TSSOP-20` | 0.65mm pitch, 4.4mm body | down the left, up the right |
| `QFN-16` (3×3), `QFN-20` (4×4), `QFN-24` (4×4), `QFN-32` (5×5) | 0.5mm pitch | left, bottom, right, top; the exposed pad is pin N+1, also `"EP"` |
| `PinHeader_1x<N>_2.54`, `PinHeader_2x<N>_2.54` | N: 1 to 40 per row (`1x04` or `1x4`); 2.54mm pitch, 1mm drill | pin 1 square at the top (left); a 2-row header counts across, 1 2 / 3 4 |
| `MountingHole_M2`, `MountingHole_M2.5`, `MountingHole_M3` | not plated: 2.2, 2.7, 3.2mm drill | none |
| `MountingHole_M2_Pad`, `MountingHole_M2.5_Pad`, `MountingHole_M3_Pad` | plated, a pad the size of the screw head | 1 |
| `TestPoint`, `TestPoint_<d>` | a round pad, 1.5mm or `d` mm (0.5 to 3) | 1 |

## layout.json

| Key | | |
|---|---|---|
| `board.outline` | `{ "width", "height", "cornerRadius"? }`, or a polygon `[[x, y], …]` | The board's edge |
| `board.layers` | `2` | Two copper layers, `top` and `bottom` |
| `board.thickness` | `1.6` | mm |
| `rules` | below | |
| `placements` | `{ "R1": { "x", "y", "rotation"?, "side"?, "locked"? } }` | Each part's center. `side` is `"top"` (default) or `"bottom"` (mirrored, seen from the top). A part with no placement is unplaced: shown beside the board, and an error |
| `tracks` | `[{ "net", "layer", "width"?, "points": [[x, y], …], "locked"? }]` | Copper on `"top"` or `"bottom"`. `width` defaults to the net's width in `rules.netWidths`, else `rules.trackWidth` |
| `vias` | `[{ "net", "x", "y", "diameter"?, "drill"?, "locked"? }]` | Through both layers |
| `zones` | `[{ "net", "layer", "outline": "board" \| [[x, y], …] }]` | Poured in the fab files (copper fill with thermal spokes, `src/fab/README.md`); drawn as outlines in the app, and they don't count as connections: route their nets with tracks |
| `keepouts` | `[{ "layer"?: "top" \| "bottom" \| "both", "rect": { "x", "y", "width", "height" } \| "polygon": [[x, y], …], "vias"?: true }]` | Areas the router keeps tracks (and vias) out of |

The router never removes `locked` tracks and vias; `--reroute` removes the rest. Other keys in the file are kept.

### Rules

| Rule | Default | |
|---|---|---|
| `clearance` | 0.2 | Copper to copper of different nets, and copper to holes |
| `trackWidth` | 0.25 | Width of new tracks |
| `minTrackWidth` | 0.15 | The narrowest track allowed |
| `viaDiameter`, `viaDrill` | 0.6, 0.3 | New vias |
| `minHole` | 0.3 | The smallest drill allowed |
| `edgeClearance` | 0.3 | Copper to the board's edge |
| `maskMargin` | 0.05 | Solder mask opening beyond each pad |
| `silkWidth` | 0.15 | Silkscreen lines |
| `netWidths` | `{}` | Track widths by net, such as `{ "GND": 0.4, "VCC": 0.4 }` |

## Checks

Every build lists its checks; each has an id, a severity, a message and the spot it's at (`x`, `y`, and the layer, part or net when there is one).

| Id | Severity | |
|---|---|---|
| `erc.unplaced` | error | A part with no placement |
| `erc.pin-two-nets` | error | Two named nets joined through a pin |
| `erc.single-pin-net` | warning | A named net with one pin |
| `erc.unknown-placement` | warning | A placement for a part the circuit doesn't have |
| `drc.unrouted` | error | A connection still missing (one per ratsnest line) |
| `drc.short` | error | Copper of two nets touching |
| `drc.clearance` | error | Copper of two nets, or copper and a hole, closer than `clearance` |
| `drc.track-width` | error | A track under `minTrackWidth` |
| `drc.hole-size` | error | A drill under `minHole` |
| `drc.annular-ring` | warning | A via with under 0.1mm of copper around its hole |
| `drc.edge-clearance` | error | Copper closer than `edgeClearance` to the edge, or off the board |
| `drc.off-board` | error | A part's courtyard past the edge |
| `drc.courtyard` | error | Two parts' courtyards overlapping on the same side (through-hole parts count on both) |
| `drc.keepout` | error | A track or via in a keepout |
| `drc.unknown-net` | warning | Tracks or vias on a net the circuit doesn't have |
| `drc.zone-unfilled` | info | A zone, poured only in the fab files |

## preview.png

The picture on the design's card in Designs and in Search: the board from above, top over bottom, 640 × 400, transparent around the board and through its holes so it sits on light and dark cards alike. It leaves out the ratsnest, parts not placed yet, and designators too small to read on a card.

Otterflo owns it, as it owns a UI design's `index.html`: don't edit it. It is drawn where the circuit runs, never on a server: by the design's sandbox while someone who can edit has the design open, and by `otterflo-pcb build`, which redraws it after every build, checks or not (after `--route`, so it shows the routes), and prints `preview: <path>`. A circuit that doesn't build leaves the last one as it was; `--no-preview` skips it.

## otterflo-pcb

```
otterflo-pcb build <folder> [--json] [--route] [--reroute] [--render board,top,bottom,schematic] [--out <dir>] [--export fab] [--no-preview] [--timeout <seconds>]
otterflo-pcb footprints
otterflo-pcb docs
```

- Prints `<name>: 21 parts (21 placed), 9 nets, 38 of 38 connections routed (100%), board 50.00 × 36.00mm, …`, then `checks: 0 errors, 2 warnings` and every check as `<severity> <id> (<x>, <y> <layer>): <message>`.
- A build error prints `error circuit.js:7:33: R1 has no pin "3". Its pins: 1, 2`.
- `--route` routes the unrouted connections and writes `layout.json`; `--reroute` first removes the unlocked tracks and vias.
- `--render` writes PNGs, drawn by our own rasterizer: `board` (both layers), `top`, `bottom`, `schematic`. They go to `--out`, or to a new temporary folder; the paths are printed.
- `--export fab` writes the fab files into `<folder>/fab/`.
- Every build redraws `<folder>/preview.png`, checks or not, and prints `preview: <path>`; a circuit that doesn't build, or `--no-preview`, leaves it alone.
- `--json` prints one object: `{ ok, stats, checks, logs, route?, renders?, fab?, preview? }`, or `{ ok: false, error }`.
- Exits 1 when any check is an error or the build fails, 2 on a usage mistake.

`pnpm --filter @otterflo/pcb build` bundles it into one file, `dist/cli.js`, with this README beside it. It needs Node and nothing else.

## In code

```ts
import { build, evaluate, compileBoard, parseLayout, serializeLayout, samples } from "@otterflo/pcb";
import { ops } from "@otterflo/pcb/runtime"; // what the design's sandbox loads
import { starterFiles } from "@otterflo/pcb/starter"; // what the API and the new-design menu call
```

- `evaluate(files)` → `PcbResult`: `{ ok: true, netlist, board, checks, stats, logs }` or `{ ok: false, error: { file, message, line?, column? }, logs }`. `files` is `{ "circuit.js", "layout.json", "params.json"? }`.
- `build(files)` is the same, throwing on a build error, with the parsed `layout` too.
- `ops` is what the design's sandbox runs: `evaluate({ files })`, `route({ files, nets?, timeoutMs? })` → `{ layout, text, routed, failed, ms, timedOut }`, `preview({ files, width?, height? })` → `{ png, width, height }` (preview.png's bytes, 640 × 400 unless asked), `export({ files, format: "fab", name? })` → `{ files: { name: bytes } }`. `route`, `preview` and `export` throw a `PcbBuildError` (its `error` is what `evaluate` returns) when the circuit doesn't build. Code from a design runs only there or in an agent's sandbox, never in the app's own origin.
- `starterFiles(name)`: a new PCB's files, a 555 timer blinking an LED, placed and ready to route.
- `samples`: the starter, a 21-part sensor board and a broken circuit, for galleries and tests.
- Layout edits, each returning a new `Layout`: `placePart(layout, ref, { x, y, rotation?, side? }, { grid? })`, `rotatePart`, `flipPart`, `unplacePart`, `clearRoutes(layout, nets?)`, `unroutePart(layout, board, ref)`, `setRules`, `setBoardSize`, `setThickness`. Write the result with `serializeLayout`.
- `bomRows(netlist)`: the bill of materials grouped by value, footprint and part number (parts marked `dnp` left out), and `refRanges(["R1", "R2", "R3"])` → `"R1–R3"`.
- The board (`Board`) has every pad, part, track, via, silkscreen item and ratsnest line in board coordinates; `types.ts` describes them all.

## More

- [The router](src/route/README.md): how `--route` and **Route all** connect a board, its options and its limits.
- [The fab files](src/fab/README.md): what `--export fab` writes, each file's name and layer, units, zone fills and known limits.

## Tests

`pnpm --filter @otterflo/pcb test`: the land pattern equations and every footprint (pads inside courtyards, 0.2mm between pads), the circuit API and its messages, line numbers for syntax and runtime errors, layout.json, the compiled board (rotation, the bottom side), connectivity, each DRC rule, the runtime's ops, the starter, the CLI, previews (`src/render/__tests__/preview.test.ts`), and routing, fab files and renders once they're wired (`src/__tests__/outputs.test.ts`).
