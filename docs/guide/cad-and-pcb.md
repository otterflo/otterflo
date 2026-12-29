# CAD models and circuit boards

Design makes more than screens and graphics. Next to a design of artboards you can make a **CAD model**, a part you can 3D print or send to a machine shop, and a **PCB**, a circuit board you can order from a board house. Both live in your files like any design, sync to your computer, keep their version history, and open wherever a design opens: in Files, full width in Design, and beside a chat.

## Make one

- In **Designs**, choose **+ New design**. The switch at the top of its window has **Design**, **CAD model** and **PCB**. **New CAD model** and **New PCB** are also in the page's **···**.
- Say [where it goes](designs.md#make-a-design), name it and choose **Create**. Each starts with a small working example to change.
- Or ask an agent: "Make a CAD model of a wall bracket for a 40 mm pipe in /Hardware/Field sensor" works the same way.

## What's inside

A CAD model or a PCB is a folder, like any design. Its `design.json` says what it is (`"kind": "cad"` or `"kind": "pcb"`), and the rest is plain text you and agents can read and change:

| | CAD model | PCB |
|---|---|---|
| The design itself | `model.js`: the shape, built from boxes, cylinders, sketches and the like | `circuit.js`: the parts and how they connect |
| What you change on screen | `params.json`: the numbers the sliders move | `layout.json`: the board's size, where each part sits, and the tracks |
| What you export | `exports/`: STL, 3MF and GLB files | `fab/`: Gerbers, drill files, the parts list and the placement file |

Agents edit these files, then build the design in their run to look at it and to check it.

## The bar above it

The bar is the one every file has. At the right:

- **The view switch**: a CAD model's **Model** and **Code**; a PCB's **Board**, **Schematic**, **BOM** and **Code**. ⇧⌘M flips to Code and back.
- **Share** (⇧⌘E, Ctrl Shift E): who can open it, its link, and under **Export** the files to make of it. A file you export downloads, and is kept in the design's folder when you can change the design.
- **The time of the last change** opens the design's **History** beside it. Choose a change to see it, and press Esc to go back to where you were.
- **···** for the design's **Tasks**, Change icon, Add to Favorites, Copy link, Rename, Move to… and Delete. On Home it has **Open in Designs** too.

## Code

**Code** shows the design's source files in tabs, in the same editor as any text file. It saves as you type. If the design doesn't build, the problem is listed under the editor with its file and line: choose it to jump there.

If someone, or an agent, saves a newer version of a file while you have changes in it, Otterflo asks: **Show theirs** or **Keep mine**.

## Checks

Otterflo checks each design as it builds and lists what it finds in a strip at the bottom: a summary with the count of errors and warnings, and **Locate** to show where one is. Open the strip for the full list; choosing a check highlights its spot. Nothing is marked on the model or the board until you ask.

## Safe to open

A design's code runs only in a sealed-off sandbox in your browser, with no network and no access to your account, and in an agent's own sandbox when an agent builds it. It never runs on Otterflo's servers.

## A design this version doesn't know

A design made by a newer version of Otterflo opens on its files, with a line saying it needs a newer version. You can still read and change its files.

## Find them in Designs

They are on the wall with your other designs ([Designs](designs.md)), and their second line says what they are: "PCB · Development · Friday". In the side panel, **PCB designs** and **CAD models** show only those, once you have one. The picture is the design's `preview.png`, drawn again a few seconds after the design changes. Search and Home show it too.

## CAD models

A CAD model is a design for a 3D part: an enclosure, a bracket, a knob, a mount. Make one with **New design › CAD model**: it starts as a small enclosure with a snug lid, screw bosses and vent slots, ready to change.

### Ask an agent

Describe the part in a chat: "a wall bracket for a 20 mm pipe with two screw holes", or "make the enclosure 10 mm taller and add a USB-C opening on the left side". The agent changes the model, builds it, fixes what the checks find, and looks at pictures of the part from several sides before it tells you it's done. It puts the sizes you'll want to change into the model's parameters, so you can adjust them yourself later without asking again.

### Using the model view

**Model** shows the model in 3D, built again from its files whenever they change.

- **Look around.** Drag to turn the model, right-drag to move it, and scroll to zoom. The menu at the top left jumps to **Isometric**, **Front**, **Top**, **Right**, **Back** or **Bottom**, and so does clicking a face of the cube at the top right. **Fit** brings the whole model back into view. The menu beside it switches between **Shaded with edges**, **Shaded** and **Wireframe**. The axes at the bottom left show which way is which: Z is up, and every size is in millimeters.
- **Components**, at the left, lists the model's parts. A slash in a part's name puts it in an assembly: "Enclosure/Lid" is the lid in Enclosure. Click a part in the list or on the model to select it, and Shift-click to add another. The eye beside a part hides it.
- **Ask about a part.** Select it, then write in the message box: the message says which part you mean.
- **The selected part** is outlined in blue, with its length, width and height drawn beside it. The panel at the right names it ("Lid, Solid · 2 of 2").
- **Dimensions** are the model's numbers from `params.json`. Type a value and press Enter, press ↑ or ↓ to step (with Shift, ten steps), or drag a number's name left and right. The model rebuilds as you change it and saves a moment after you stop, so agents see your numbers too. Switches and menus there turn features on and off.
- **Material** sets what the selected parts are made of (with nothing selected, the material for every part that has none of its own) and shows the estimated mass. It's kept in `design.json`.
- **Inspect.** **Section view** cuts the model across X, Y or Z; slide to move the cut. **Exploded view** pulls the parts apart so you can see how they fit.
- **Measure**, the ruler at the top right: click two points to see the distance between them, and how far apart they are along X, Y and Z. A click near a corner snaps to it. Press Esc to stop.
- **Checks**, under the model, count the errors and warnings and show the first one. **Locate** zooms to it and marks the spot for a few seconds. Open the strip for every check.
- **When a change doesn't build**, a card says what went wrong and where ("model.js, line 5"), and the last model that built stays on screen behind it. Fix it in **Code**, or ask an agent.
- **Beside a chat**, or in any narrow pane, the parts list and the panel at the right fold away: the buttons at the canvas's top corners open them.

If you can only view the model, you see the same numbers with the fields turned off.

### Parameters

A model's parameters are the numbers and choices that shape it: its length, its wall thickness, whether it has vents. Each one has a range and a unit, and the model rebuilds as you change it. The values you set are saved in the design for everyone.

### Parts

A model can be one solid or several parts, each with its own name and color, such as a box and its lid. Parts named with a slash, such as `Enclosure/Base` and `Enclosure/Lid`, group into an assembly, here Enclosure.

### Checks

Every build checks the part:

- **Errors**: the model is empty, or a part isn't watertight (it has holes or loose edges, so it can't be printed or measured).
- **Warnings**: two parts overlap, or a wall is thinner than the model's thinnest printable wall (its `minWall` parameter), or the model is meters across, which usually means a size was meant in millimeters.
- **Notes**: a tiny loose piece that may not print.

Each check says where it is. Errors need fixing before you print or send a part; warnings are worth a look.

### Files to print or share

Under **Share**, **Export** makes the part as:

- **STL**, for 3D-printing slicers and most CAD tools: every part in one file.
- **3MF**, for slicers that keep each part's name and color.
- **GLB**, for 3D viewers, slides and augmented reality: one mesh per part, in its color.

Exports go in an `exports` folder beside the model's files.

### The files

A CAD model is a folder of plain files, so you can read and change them, and they keep their history like any file.

- `model.js` is the model: JavaScript that builds the part from boxes, cylinders and flat sketches, joined, cut and repeated. Agents write it.
- `params.json` holds the parameters: each one's value, range, step, unit and label.
- `design.json` marks the folder as a CAD model.

Sizes are in millimeters, with Z up. A short model looks like this:

```js
export default function model({ cad, params }) {
  const plate = cad.box({ size: [params.width, 40, 3], radius: 4 });
  const hole = cad.cylinder({ diameter: 4, height: 10, center: true });
  return plate.subtract(hole.gridPattern({ count: [2, 2], step: [params.width - 10, 30], center: true }));
}
```

The full reference, every function with its arguments and an example, is the CAD package's [README](https://github.com/otterflo/otterflo/blob/main/packages/cad/README.md). Agents check their work in their sandbox with `otterflo-cad build <folder> --render iso`, which prints the size, the volume and every check, and draws pictures of the part.

## Circuit boards (PCB)

A PCB is a design for a two-layer circuit board. Make one with **New design › PCB**: it starts as a small working circuit, a 555 timer that blinks an LED, with its parts already on the board.

### Ask an agent

The easiest way to make a board is to describe it in a chat: "a USB-powered board with a 3.3 V regulator, an I2C temperature sensor and a status LED, 40 by 25 mm". The agent writes the circuit, places the parts, routes the board, checks it and fixes what the checks find, then looks at pictures of the board and the schematic before it tells you it's done. Ask for changes the same way: "move the LED to the top edge", "use 0603 resistors", "make the power tracks wider".

### What you see

- **Board** shows the board from above: the board in dark green, copper on the top layer in copper and on the bottom layer in blue, the silkscreen in white, and thin lines (the ratsnest) for connections that still need a track. Drag a part to move it; **R** rotates it and **F** flips it to the other side. **Route all** draws the tracks for every connection that's missing; **Undo** takes them back.
- **Schematic** draws the circuit: each part as a box with its pins named, nets as labels and power as symbols. Select a part to find it on the board too.
- **BOM** lists what to buy: references, value, footprint, part number and quantity.
- **Code** shows the files the board is made of.

The **Design checks** under the board list what would make a bad board: parts that aren't placed, copper too close together, connections that aren't routed, parts over the edge. Select one and the board shows where it is. Errors need fixing before you order boards; warnings are worth reading.

### Using the board

- **Move around**: drag an empty spot (or hold Space and drag) to pan, and pinch or hold ⌘ (Ctrl on Windows and Linux) and scroll to zoom. The zoom menu at the top right has **Fit** (⇧1), 50%, 100% and 200%. The board's width and height are marked in millimeters, with a 10 mm scale bar under it.
- **Select**: click a part, or pick it in **Components** on the left. Click a track or a via to select its net: its copper lights up and the rest dims. A part you select in the schematic is selected on the board too. What you select goes along with a message you write beside the board, so "move this to the top edge" is enough.
- **Move a part**: drag it. It snaps to the grid shown in the status bar (0.1, 0.25 or 0.5 mm; click **Snap on** to turn snapping off). The arrow keys nudge the selected part one grid step, ten with Shift. **R** turns it 90°, **F** flips it to the other side, or type its X, Y, rotation and side in the inspector. A part with no place yet waits beside the board under **Unplaced**: drag it on.
- **Draw a track**: choose **Route** at the top left (X), click a pad, a via or a track, then click for each corner; tracks run straight or at 45°. Click a pad of the same net, or press Enter, to finish, and Esc to stop. **V** drops a via and carries on on the other layer. The layer you draw on is the highlighted one in **Layers**, and in the status bar; click either, or press L, to switch.
- **Route all** routes every connection that's missing and says how many it routed, with **Undo**. ⌘Z (Ctrl Z) undoes any change you made on the board, and ⇧⌘Z (Ctrl Shift Z) redoes it.
- **Layers**: the eye beside a layer shows or hides it: front and back copper, the silkscreen, the outline and the ratsnest.
- **Board setup**: with nothing selected, the inspector shows the board's size, its layers and thickness, and the clearance and track width new tracks use. What you change there is saved to `layout.json`.
- **Design checks**: the strip under the board shows the counts and the first issue. **Locate** takes you to it and marks the spot for a moment; open the strip for the whole list.
- **Beside a chat**: the Layers and Components panel and the inspector open from the buttons at the top corners of the board.
- **Schematic** is drawn from the circuit every time it builds, so you don't move things in it. Move around as on the board, and click a part or a net to select it. Parts with nothing connected, such as mounting holes, are under **Mechanical** at the bottom.
- **BOM** groups the parts by value, footprint and part number, with **Copy as CSV**. Mounting holes and test points aren't ordered, so they're listed under the table.

### Order boards

Under **Share**, **Files for the factory** writes what a board maker needs into a `fab` folder beside the design: Gerber files for each layer, drill files, the bill of materials (`bom.csv`), the positions for assembly (`positions.csv`) and a zip of them all to upload to the maker.

### The files

A PCB is a folder of plain files, so you can read and change them, and they keep their history like any file.

- `circuit.js` is the circuit: each part with its footprint, value and part number, and which pins connect. Agents write it.
- `layout.json` is the board: its size and shape, the design rules (such as the space between copper), where each part sits, and the tracks. Dragging parts, drawing tracks and **Route all** write it.
- `design.json` marks the folder as a PCB.

Footprints come from Otterflo's own library: resistors, capacitors and LEDs in four sizes, SOT-23, SOIC, TSSOP and QFN chips, pin headers, mounting holes and test points. Copper zones (a ground fill) are poured in the fab files; on the board they show as outlines, and their connections still need tracks.
