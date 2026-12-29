import { starterFiles } from "@otterflo/cad/starter";
import { CubeIcon } from "@otterflo/ui/lib/icons";
import { EXPORT_FORMATS, exportCad } from "./export";
import { registerDesignKind } from "../registry";
import { lazyPart } from "@/lib/lazy-part";

/*
 * The CAD model kind (contracts: CAD and PCB designers, section 3): a design whose design.json says
 * `"kind": "cad"`. Its view is Model (Code comes from the seam), its source model.js and
 * params.json, and what Share makes of it STL, 3MF and GLB.
 */

// The 3D view is large: its code comes with the first model somebody opens.
const CadModelView = lazyPart(() => import("./model-view").then((module) => ({ default: module.CadModelView })));

registerDesignKind({
  id: "cad",
  label: "CAD model",
  icon: CubeIcon,
  views: [{ id: "model", label: "Model", icon: CubeIcon }],
  sourceFiles: ["model.js", "params.json"],
  starter: (name) => starterFiles(name),
  View: CadModelView,
  exportFormats: EXPORT_FORMATS,
  onExport: async (ctx) => {
    await exportCad(ctx);
  },
});
