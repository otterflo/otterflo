/*
 * The seam between the core (circuit, layout, board, checks, runtime, CLI) and the pieces built
 * beside it: the autorouter (src/route/), the fab files (src/fab/), the schematic layout
 * (src/schematic/) and the PNG renders and preview (src/render/). The runtime's ops and the CLI's
 * flags call only these.
 */

export { route } from "./route/index.js";
export { exportFab } from "./fab/index.js";
export { previewSize, renderBoard, renderPreview, renderSchematic } from "./render/index.js";
export { layoutSchematic } from "./schematic/index.js";
