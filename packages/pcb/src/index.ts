/*
 * @otterflo/pcb: circuit boards in Design. See README.md for the circuit API, the footprints,
 * layout.json and the CLI.
 */
export * from "./types.js";
export { createCircuit, CircuitError, isPowerName, type Pcb, type Part, type Pin, type Net, type PartOptions, type Connectable } from "./circuit.js";
export { findFootprint, footprintNames, closeFootprints, FAMILIES } from "./footprints/library.js";
export { landPattern, FILLETS } from "./footprints/ipc.js";
export { parseLayout, serializeLayout, emptyLayout, DEFAULT_RULES, LayoutError, naturalCompare } from "./layout.js";
export { compileBoard } from "./compile.js";
export { connectivity, copperItems, netGroups } from "./connectivity.js";
export { runDrc, runLayoutErc } from "./checks/drc.js";
export { build, evaluate, statsOf, readParams, type Built, type PcbFiles } from "./evaluate.js";
export { compileModule, SourceError } from "./source.js";
export { textStrokes, textWidth } from "./font.js";
export * as geometry from "./geometry.js";
export { padPolygon, padShape, outlinePolygon, partTransform } from "./geometry.js";
export { samples, layoutText } from "./samples.js";
export { starterFiles } from "./starter.js";
export { placePart, rotatePart, flipPart, unplacePart, clearRoutes, unroutePart, netsOfPart, setRules, setBoardSize, setThickness } from "./edit.js";
export { bomRows, refRanges, type BomRow } from "./bom.js";
export { ops, PcbBuildError, type RuntimeContext, type RouteOutput, type PreviewInput, type PreviewOutput } from "./runtime.js";
export { route, exportFab, layoutSchematic, renderBoard, renderPreview, renderSchematic } from "./outputs.js";
