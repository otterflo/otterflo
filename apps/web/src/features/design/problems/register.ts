import { registerDesignExtension } from "../extensions";
import { DesignProblemsBar } from "./design-problems";

/*
 * A design's problems (contracts/design.md, "Fix with agent"): a bar when design.json won't read or
 * the selected artboard fails its checks, with Fix with agent first.
 */
registerDesignExtension({
  bottomBars: [{ id: "problems", order: 5, Component: DesignProblemsBar }],
});
