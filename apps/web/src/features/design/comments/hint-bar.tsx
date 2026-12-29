import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Comment01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { DesignApi } from "../extensions";
import { reviewKeys } from "../review/api";
import { commentKeys } from "./api";
import { subscribeDesignEvents } from "./design-events";
import { commentsUi, updateCommentsUi } from "./ui-state";

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || Boolean(target.closest("input, textarea, select, [role='menu'], [role='listbox'], [role='dialog']")));

/**
 * The comment tool's bar (W109): "Click to pin a comment · @ an agent to fix it · Esc". It is
 * mounted for as long as the design is open, so it also keeps the comments live (the design's
 * activity stream) and handles the tool's keys: R replies to the thread in focus, Esc drops a
 * pin that isn't posted, then leaves the tool.
 */
export function CommentsHintBar({ api }: { api: DesignApi }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const nodeId = api.design.nodeId;
  const commentTool = api.tool === "comment";

  // Live updates: another person's or an agent's comment refetches the threads and the checks.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeDesignEvents(workspace.id, nodeId, (event) => {
      if (event.type !== "design.comment") return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: commentKeys.list(workspace.id, nodeId) });
        void queryClient.invalidateQueries({ queryKey: reviewKeys.checks(workspace.id, nodeId) });
      }, 250);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [workspace.id, nodeId, queryClient]);

  // The tool opens the Comments panel, unless that would cover the canvas somebody wants to click on: then
  // it opens with the click. Leaving the tool gives the inspector back.
  const opened = useRef(false);
  const { rightPanel, setRightPanel, panelFits } = api;
  useEffect(() => {
    if (commentTool && rightPanel !== "comments") {
      if (panelFits) setRightPanel("comments");
      opened.current = true;
    } else if (!commentTool && opened.current) {
      opened.current = false;
      updateCommentsUi(nodeId, { draft: null });
      if (rightPanel === "comments") setRightPanel("inspector");
    }
    // Only the tool changing decides this; the person may close or reopen the panel in between.
  }, [commentTool]);

  // R and Esc while the tool is on. Capture, so they win over the canvas's own R (rectangle).
  const { setTool } = api;
  useEffect(() => {
    if (!commentTool) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      const state = commentsUi(nodeId);
      if (event.key === "r" || event.key === "R") {
        if (!state.active) return;
        event.preventDefault();
        event.stopPropagation();
        updateCommentsUi(nodeId, (current) => ({ replyFocus: current.replyFocus + 1 }));
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (state.draft) updateCommentsUi(nodeId, { draft: null });
        else setTool("move");
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [commentTool, nodeId, setTool]);

  if (!commentTool) return null;
  return (
    <div className="flex h-[30px] items-center gap-2 rounded-lg bg-popover px-2.5 text-xs text-popover-foreground shadow-floating">
      <HugeiconsIcon icon={Comment01Icon} strokeWidth={1.75} className="size-3.5 text-tint-foreground" />
      <span className="font-medium whitespace-nowrap text-foreground">Click to pin a comment</span>
      <span className="whitespace-nowrap text-muted-foreground">@ an agent to fix it</span>
      <button type="button" onClick={() => setTool("move")} className="rounded-sm outline-none" aria-label="Leave the comment tool">
        <Kbd variant="quiet" size="sm">
          Esc
        </Kbd>
      </button>
    </div>
  );
}
