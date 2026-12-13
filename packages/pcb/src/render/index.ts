/*
 * PNG renders for the CLI's `--render` (and anything else that wants a picture): the board from
 * the fab layers' own plotting operations, and the generated schematic; and the design's
 * preview.png. Our own rasterizer and PNG encoder, no native dependencies and no platform APIs.
 */
export { renderBoard, rasterizeBoard, type BoardRenderOptions, type BoardView } from "./board.js";
export { renderPreview, rasterizePreview, previewSize, PREVIEW_WIDTH, PREVIEW_HEIGHT, PREVIEW_MARGIN, MAX_PREVIEW_SIZE, type Preview, type PreviewOptions } from "./preview.js";
export { renderSchematic, rasterizeSchematic, type SchematicRenderOptions } from "./schematic.js";
export { encodePng } from "./png.js";
