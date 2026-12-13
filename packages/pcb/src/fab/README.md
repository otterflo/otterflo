# Fab files

`exportFab(board, netlist, { name })` turns a compiled board into the files a fab house needs to make and assemble it. It is pure: no I/O and no platform APIs, so the design's sandbox in the browser and the `otterflo-pcb` CLI (`--export fab`) make the same bytes. Export writes them to the design's `fab/` folder.

```ts
const { files, warnings } = exportFab(board, netlist, { name: "Sensor board" });
// files: { "Sensor-board-F_Cu.gtl": Uint8Array, …, "Sensor-board-fab.zip": Uint8Array }
```

`warnings` lists what was left out or worth a look: parts that aren't placed, zones that couldn't pour.

## Files

The design's name becomes the file stem: spaces turn into `-`, and anything but letters, digits, `.`, `_` and `-` is dropped (`Sensor board` → `Sensor-board`; no name → `board`). Gerber names follow KiCad's layer names with Protel extensions, which fab houses recognize by either part.

| File | Format | What it holds |
|---|---|---|
| `<stem>-F_Cu.gtl` | Gerber X2, `Copper,L1,Top` | Top copper: pads, tracks, vias, zone fills |
| `<stem>-B_Cu.gbl` | Gerber X2, `Copper,L2,Bot` | Bottom copper, the same |
| `<stem>-F_Mask.gts` | Gerber X2, `Soldermask,Top`, negative | Top solder mask openings |
| `<stem>-B_Mask.gbs` | Gerber X2, `Soldermask,Bot`, negative | Bottom solder mask openings |
| `<stem>-F_Silkscreen.gto` | Gerber X2, `Legend,Top` | Top silkscreen |
| `<stem>-B_Silkscreen.gbo` | Gerber X2, `Legend,Bot` | Bottom silkscreen |
| `<stem>-F_Paste.gtp` | Gerber X2, `Paste,Top` | Top paste (the stencil) |
| `<stem>-B_Paste.gbp` | Gerber X2, `Paste,Bot` | Bottom paste |
| `<stem>-Edge_Cuts.gm1` | Gerber X2, `Profile,NP` | The board outline |
| `<stem>-PTH.drl` | Excellon | Plated holes: vias and plated pads |
| `<stem>-NPTH.drl` | Excellon | Holes without copper (plain mounting holes); written only when the board has some |
| `bom.csv` | CSV | The bill of materials |
| `positions.csv` | CSV | Pick and place |
| `<stem>-fab.zip` | zip | All of the above, to upload in one go |

## Units and coordinates

Millimeters everywhere. Every file shares one origin, the board's own: bottom left, +y up, seen from the top. Bottom layers are not mirrored (fab houses expect them as seen through the board from the top), so bottom silkscreen text reads backwards in the file and right way round on the board.

- Gerber: RS-274X with X2 attributes, `%FSLAX46Y46*%` and `%MOMM*%` (coordinates are integers of millionths of a millimeter), absolute, linear draws only.
- Excellon: `METRIC` with explicit decimal points (`X12.5000Y4.0000`), tool sizes in millimeters (`T1C0.300`), absolute.
- CSV: millimeters with four decimals, degrees with two.

## What each layer holds

**Copper.** Pads are flashes: circle, rectangle and obround apertures when the pad sits at a right angle, and three aperture macros of our own otherwise: `OFRoundRect` (rounded rectangles, at any angle), `OFRect` and `OFOval` (rectangles and ovals at other angles). The macros take the corner points ready-rotated, so no reader has to rotate a primitive. Tracks are draws with a circle aperture of the track's width, vias are round flashes. Pads, tracks and vias carry X2 object attributes: `.N` (net), and for pads `.P` (ref, pin) and `.C` (ref). Parts that aren't placed are left out.

**Zone fills.** Each zone (`zones` in layout.json) pours its net, written with the format's polarity steps, in this order:

1. The zone's outline, dark (a region).
2. Clear everything outside the board, and a band along the board's edge as wide as `rules.edgeClearance`.
3. For the zone net's pads inside the zone: clear a gap around each (the clearance, at least 0.25 mm), then draw four spokes across it, along the pad's axes, as wide as the net's track width (`rules.netWidths`, else `rules.trackWidth`) but never wider than the pad. Spokes stop inside the zone.
4. Clear every other net's copper grown by `rules.clearance`: pads, tracks and vias (pads with no net too), holes without copper (by the larger of the clearance and the edge clearance), and keepouts on that layer.
5. Then the copper itself (tracks, vias, pads) is drawn dark on top.

Clearing after the spokes means no spoke comes closer to other copper than the rules allow. Vias and tracks of the zone's net join the pour solidly.

**Solder mask.** Openings over every pad on that side, grown by `rules.maskMargin` (a rectangle stays a larger rectangle, as fab houses expect), and over holes without copper on both sides. Vias are tented (covered). The files are negative: what they draw is where the mask is *not*.

**Silkscreen.** Footprint lines and circles, filled dots (pin 1 marks), and text (reference designators and any other silk text) in our stroke font (`src/font.ts`), so the fab prints what the board view shows. Every stroke is cut back where it would come within `rules.maskMargin` + 0.05 mm of a pad or a hole without copper; a dot that would is left out. Circles are drawn as short straight segments.

**Paste.** Surface-mount pads at their own size, for parts that get populated (do-not-populate parts get no paste). Through-hole pads get none.

**Outline.** The board's outline as one closed path of 0.1 mm draws. Rounded corners are short straight segments.

**Drill files.** One tool per hole size and kind (via or component), smallest first, each with an X2-style comment attribute (`; #@! TA.AperFunction,Plated,PTH,ViaDrill`). The file function comment (`; #@! TF.FileFunction,Plated,1,2,PTH` or `NonPlated,1,2,NPTH`) tells fab houses which is which.

**bom.csv.** `References,Quantity,Value,Footprint,MPN`, one row per group of parts with the same value, footprint and part number: the rows of `bomRows`, the same grouping as the app's BOM view. References are listed in full (`"R1,R2,R3"`), never as ranges. Do-not-populate parts (mounting holes and test points by default) are left out; parts not placed yet stay on it.

**positions.csv.** `Ref,Value,Footprint,X,Y,Rotation,Side`: each populated, placed part's center, its rotation in degrees counterclockwise as layout.json has it, and `top` or `bottom`. For bottom parts the rotation is the one in layout.json (seen from the top, the footprint mirrored left to right); fab houses differ in how they read bottom rotations, so check their placement preview.

**The zip.** Every file above. Each entry is deflated, or stored when deflating doesn't make it smaller. Entries carry a fixed date (1 January 2026), so the same board always makes the same zip.

## Renders

`src/render/` draws PNGs for the CLI's `--render` from the same plotting operations (`plot.ts`) the Gerbers are written from, zone fills and clipped silkscreen included: `renderBoard(board, { view: "board" | "top" | "bottom", pxPerMm?, theme? })` and `renderSchematic(schematic, { theme? })`. `board` shows both sides, the top over the bottom; `bottom` is seen from below (mirrored left to right). Unplaced parts appear faded beside the board, and missing connections as thin yellow lines (both in `board` and `top`). The rasterizer, the PNG encoder and the DEFLATE behind both the zip and the PNGs are our own; none of them needs a platform API.

## Known limits

- Zones: one net pours per copper layer. A zone of a second net on a layer that already pours another is left unfilled, with a warning. Pour that ends up touching nothing (an island) is kept, and thin slivers between clearances aren't removed. Every pad of the zone's net inside it gets a thermal relief (no solid-connection option yet).
- Two layers only, through vias only: no blind or buried vias, no slots, no plated board edges, no castellations.
- Curves (rounded board corners, circles on silk) are written as straight segments, within about 0.01 mm.
- Silkscreen is cut away from pads but not from the board's edge or from other silk.
- No IPC-D-356 netlist, drill map or fab drawing yet.
- The DEFLATE uses its fixed Huffman tables: zips are a few percent larger than zlib's best.
