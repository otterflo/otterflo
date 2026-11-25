import { registerDesignExtension } from "../extensions";
import { BrandWarningsOverlay } from "./brand-warnings";

/*
 * The brand kit on the canvas (W107): dashed outlines and "Off-brand font · use Fraunces?" chips
 * with Swap on elements that leave the kit. They warn and never block.
 */
registerDesignExtension({
  overlays: [{ id: "brand-warnings", order: 30, Component: BrandWarningsOverlay }],
});
