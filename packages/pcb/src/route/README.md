# The router

`route(board, layout, options?)` makes a board's missing connections: it takes the compiled `Board` and its `layout.json` and returns the layout with new tracks and vias appended, plus what it made and what it couldn't. Two copper layers, tracks at 0°, 45° and 90°, vias where a path changes layer. Our own code, no dependencies.

```ts
import { route } from "@otterflo/pcb";

const result = route(built.board, built.layout, {
  nets: ["SDA", "SCL"],          // only these nets (default: every net)
  timeoutMs: 15_000,             // stop after this long (default 15s)
  onProgress: (done, total) => {}, // connections made so far, of those missing at the start
});
// result.layout   layout.json with the new tracks and vias appended
// result.routed   connections made
// result.failed   [{ net, from: "U1.5", to: "J1.5" }] still missing, pad by pad
// result.ms, result.timedOut
```

The CLI's `otterflo-pcb build <folder> --route` and the runtime's `route` op call it.

## What it promises

- **Rules.** Track width is `rules.netWidths[net]` or `rules.trackWidth`; vias are `rules.viaDiameter` / `rules.viaDrill`. New copper keeps `rules.clearance` from every other net's copper (pads, tracks, vias, holes), `rules.edgeClearance` from the outline, stays out of keepouts on their layers, and out of keepouts that ban vias. Every segment and via it writes passes an exact geometric check first, so a routed board has no clearance, edge or keepout errors from the router's copper.
- **Layers.** Surface-mount pads are reached only on their own layer; through-hole pads on both. Vias stay off surface-mount pads, except large pads of their own net (thermal pads at least 3 via diameters across, such as a QFN's exposed pad).
- **Existing copper.** Tracks and vias already in the layout stay exactly where they are, locked or not, and copper that already touches counts as connected. New tracks and vias are appended; nothing else in the layout changes, and the input isn't modified.
- **The connections.** Per net, the islands of copper that don't touch yet, joined by a minimum spanning tree between their nearest pads: the same set the ratsnest draws. `failed` lists what's still missing in that same shape, so its length equals the build's `unrouted` count.
- **Deterministic.** The same board and layout give the same tracks, unless the timeout cuts a run short.
- **Clean output.** Points on the 0.01mm lattice, except where a track ends at a pad's center (or turns just outside it, on the micrometer lattice). Tracks end at pad centers, no turn sharper than 90°, 90° corners chamfered where there's room.

## How it works

1. **Grid.** Nodes every 0.1mm for the default rules (about a quarter of track width plus clearance), 0.05mm when a part has pads under 0.6mm apart (0.5mm-pitch QFNs), coarser on boards that would need more than a million nodes per layer. The pitch and origin are multiples of 0.01mm.
2. **Rasters.** For each track width in use, and for the via, one raster per layer records which net's copper is within reach of a track (or via) centered on each node: reach is clearance plus half the width, grown by a little slack so the straight piece between two legal neighbors is legal too. Hard rasters hold pads, holes, existing copper, the edge and keepouts; soft rasters hold the router's own copper, which it may rip up.
3. **Order.** Shortest connections first.
4. **Search.** A* over (layer, node) with 8 octilinear moves and a via move. A 45° turn costs 0.2mm, a 90° turn 0.6mm, sharper turns aren't allowed; a via costs 5 via diameters of track, more beside surface-mount pads (so fan-out vias leave room for tracks escaping a fine-pitch row). It searches from every node of the group already joined (pads, and tracks routed earlier, so later connections tee in) toward the nearest island still apart, in a window around them first.
5. **Pad entry.** A pad is entered from a node inside it, or from an **escape**: a point on one of the 8 octilinear rays from its center, joined to the first clear node beside the ray by a short jog. Escapes reach pads whose centers fall between nodes.
6. **Rip-up and reroute.** When the local search finds nothing, a second search over the whole board may cross other nets' router copper at a penalty (dearer each time that net was ripped up). The nets it crosses are ripped up and queued again, and the nodes fought over get a history cost that every later search pays, so connections stop trading the same room. Caps: 6 rip-ups of any one net, 4 rip-ups caused by any one connection, and 6 per connection in all; then up to 3 passes over what failed.
7. **Cleanup.** Each path becomes tracks (one per layer run) and vias: collinear points merged, the line pulled tight with octilinear shortcuts (straight, or one straight and one 45° piece), 90° corners chamfered, every change checked exactly.

## Limits

- Two layers; no copper zones (a zone's net is routed with tracks like any other; zones aren't obstacles).
- Grid-based: a gap narrower than the grid can resolve may be missed, and on very large boards the coarser grid routes less densely.
- No push-and-shove, no length matching or differential pairs, no neck-down of a track into a pad narrower than it (a track wider than a fine-pitch pad may not reach it: set a narrower `netWidths` for that net).
- Existing tracks and vias are never moved, locked or not: to reroute from scratch, remove the unlocked ones first (the CLI's `--reroute`).
- Fine-pitch fan-outs and crowded boards take longer (the QFN-32 test board takes about 2s) and may still leave a connection for a person, an agent or a placement change.

## Tests and benchmark

`__tests__/route.test.ts` routes hand-built boards, one behavior each; `__tests__/samples.test.ts` routes the core's samples and the boards in `__tests__/boards.ts` (a 25-part board, a QFN-32 fan-out, an L-shaped board, an 84-part 100 × 80mm board) and builds them again to check there are no errors. The benchmark prints route times:

```sh
PCB_BENCH=1 pnpm --filter @otterflo/pcb exec vitest run src/route/__tests__/bench.test.ts
```

| board | median | routed | vias |
|---|---|---|---|
| blinker (9 parts, 32 × 22mm) | ~70ms | 17/17 | 6 |
| sensor (21 parts, 50 × 36mm) | ~150ms | 38/38 | 6 |
| dense (25 parts, 50 × 40mm) | ~550ms | 54/54 | 26 |
| qfn (QFN-32 fan-out, 40 × 40mm) | ~2s | 38/38 | 19 |
| lshape (concave, keepout) | ~250ms | 16/16 | 8 |
| cells 4 × 3 (84 parts, 100 × 80mm) | ~1.5s | 153/153 | 67 |

(One laptop core; times vary with the machine and its load.)
