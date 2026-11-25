import { registerDesignExtension } from "../extensions";
import { DataSection } from "./data-section";
import { LiveBar } from "./live-bar";
import { LiveOverlay } from "./live-overlay";
import { selectedLayerOid } from "./live-bits";
import { useLiveTransform } from "./transform";

/*
 * Live data in a design (W108, contracts/design.md "Live data"): values swapped into bound layers
 * for the viewer, the inspector's Data section, badges on bound layers, and the live layers bar.
 */
registerDesignExtension({
  renderTransforms: [{ id: "live-data", order: 10, useTransform: useLiveTransform }],
  inspectorSections: [{ id: "live-data", order: 75, applies: (api) => selectedLayerOid(api) !== null, Component: DataSection }],
  overlays: [{ id: "live-data", order: 20, Component: LiveOverlay }],
  bottomBars: [{ id: "live-data", order: 20, Component: LiveBar }],
});
