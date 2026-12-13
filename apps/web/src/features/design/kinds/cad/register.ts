import { starterFiles } from "@otterflo/cad/starter";
import { CubeIcon } from "@otterflo/ui/lib/icons";
import { EXPORT_FORMATS, exportCad } from "./export";
import { CadModelView } from "./model-view";
import { registerDesignKind } from "../registry";

/*
 * The CAD model kind (contracts: CAD and PCB designers, section 3): a design whose design.json says
 * `"kind": "cad"`. Its view is Model (Code comes from the seam), its source model.js and
 * params.json, and its one action Export, a menu of STL, 3MF and GLB.
 */

registerDesignKind({
  id: "cad",
  label: "CAD model",
  icon: CubeIcon,
  views: [{ id: "model", label: "Model" }],
  sourceFiles: ["model.js", "params.json"],
  starter: (name) => starterFiles(name),
  View: CadModelView,
  exportLabel: "Export",
  exportFormats: EXPORT_FORMATS,
  onExport: async (ctx) => {
    await exportCad(ctx);
  },
});
