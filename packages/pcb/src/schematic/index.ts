/*
 * The generated schematic: `layoutSchematic(netlist)` places symbols, wires and labels;
 * `drawSchematic(schematic)` turns them into shapes any renderer can draw. Coordinates are a
 * page's (+y down), on a 10-unit grid with pins 20 apart.
 */
export { layoutSchematic, symbolBox, symbolBoxes, type LaidOutSchematic, type LaidOutSymbol } from "./layout.js";
export { drawSchematic, type SchematicShape, type ShapeRole, type TextRole } from "./draw.js";
export { SCH, boxesOverlap, isGroundName, isSmallKind, labelBox, schematicTextWidth, symbolKind, type SymbolKind } from "./geometry.js";
