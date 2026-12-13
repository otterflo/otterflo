/*
 * @otterflo/cad: CAD models (designs with "kind": "cad"). The types a run hands back, the
 * modeling API, materials, exports and the starter. The runtime is `@otterflo/cad/runtime`, the
 * starter alone `@otterflo/cad/starter`; the CLI is dist/cli.js (`otterflo-cad`).
 */

export type {
  Bounds,
  BuildError,
  CadPart,
  CadResult,
  CadStats,
  Check,
  CheckAt,
  ExportFormat,
  ExportResult,
  ModelFiles,
  ParamSpec,
  ParamsFile,
  PartMesh,
  RuntimeContext,
  Severity,
} from "./types.js";
export { CadError, Sketch, Solid, type Box2, type Box3, type Cad, type Vec2, type Vec3 } from "./api.js";
export { DEFAULT_MATERIAL, MATERIALS, massGrams, massOf, materialById, partMaterial, type Material, type MaterialId } from "./materials.js";
export { PART_PALETTE, hexToRgb, isHexColor, normalizeHex } from "./color.js";
export { parseParams, paramValues, writeParamValues, ParamsError } from "./params.js";
export { isWatertight, meshBounds, meshVolume } from "./mesh.js";
export { toStl } from "./export/stl.js";
export { to3mf } from "./export/threemf.js";
export { toGlb, readGlb } from "./export/glb.js";
export { zipStore, unzipStore } from "./export/zip.js";
export { starterFiles, STARTER_PARAMS } from "./starter.js";
export { SAMPLES, type Sample } from "./samples.js";
export { KERNEL_WASM } from "./constants.js";
export { PREVIEW_FILE, PREVIEW_HEIGHT, PREVIEW_WIDTH, type Preview } from "./render/preview.js";
