import { registerDesignExtension } from "../extensions";
import { ExportAction } from "./export-popover";
import { ExportSection } from "./export-section";

/*
 * Export and share (W110): the toolbar's Export popover (⇧⌘E) and the inspector's Export
 * section for the selected artboard (order 80).
 */
registerDesignExtension({
  toolbarActions: [{ id: "export", order: 90, Component: ExportAction }],
  inspectorSections: [{ id: "export", order: 80, applies: (api) => api.selection.artboard !== null, Component: ExportSection }],
});
