import { registerDesignExtension } from "../extensions";
import { CommentsPanel } from "./comments-panel";
import { CommentsHintBar } from "./hint-bar";
import { anchorFromHit } from "./pins";
import { PinsOverlay } from "./pins-overlay";
import { updateCommentsUi } from "./ui-state";

/*
 * Comments on a design (W109, contracts/design.md "Comments"): the comment tool (C) pins a new
 * comment where it's clicked, anchored to the layer under the pointer; pins on the canvas; the
 * Comments panel; and the tool's bar.
 */
registerDesignExtension({
  canvasClicks: [
    {
      tool: "comment",
      onClick: (api, hit) => {
        // The canvas gives the point relative to the layer under the pointer: the anchor itself.
        const board = api.design.artboards.find((artboard) => artboard.id === hit.artboard);
        const box = hit.oid ? api.measure(hit.artboard, hit.oid) : board && board.tree.width && board.tree.height ? { width: board.tree.width, height: board.tree.height } : null;
        updateCommentsUi(api.design.nodeId, { draft: anchorFromHit(hit, box), active: null });
        if (api.rightPanel !== "comments") api.setRightPanel("comments");
      },
    },
  ],
  overlays: [{ id: "comments", order: 30, Component: PinsOverlay }],
  rightPanels: [{ id: "comments", title: "Comments", Component: CommentsPanel }],
  bottomBars: [{ id: "comments", order: 30, Component: CommentsHintBar }],
});
