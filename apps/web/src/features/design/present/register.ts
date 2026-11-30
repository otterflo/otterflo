import { registerDesignExtension } from "../extensions";
import { PresentAction } from "./presenter";

/* Present (⌥P, W110): a toolbar button that shows the artboards full screen, one at a time. */
registerDesignExtension({
  toolbarActions: [{ id: "present", order: 80, Component: PresentAction }],
});
