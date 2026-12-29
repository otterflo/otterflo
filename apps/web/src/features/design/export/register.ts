import { registerDesignExtension } from "../extensions";
import { ExportSection } from "./export-section";

/*
 * The inspector's Export section for the selected artboard (W110, order 80). Share, with the files of the
 * whole design (⇧⌘E), stands in the strip under it (export-popover.tsx).
 */
registerDesignExtension({
  inspectorSections: [{ id: "export", order: 80, applies: (api) => api.selection.artboard !== null, Component: ExportSection }],
});
