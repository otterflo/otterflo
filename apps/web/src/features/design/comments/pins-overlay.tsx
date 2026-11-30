import { HugeiconsIcon, MagicWand01Icon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { initials } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import type { DesignApi } from "../extensions";
import { useShownThreads } from "./comments-panel";
import { counterScale, pinPoint } from "./pins";
import { isResolved, type CommentAnchor, type Thread } from "./threads";
import { updateCommentsUi, useCommentsUi } from "./ui-state";

/** Pins show while the comment tool is on or the Comments panel is open. */
export function pinsVisible(api: Pick<DesignApi, "tool" | "rightPanel">): boolean {
  return api.tool === "comment" || api.rightPanel === "comments";
}

/**
 * Comment pins on one artboard (W109): each thread's author as a speech bubble whose corner
 * points at the spot, the thread in focus in indigo, resolved ones as small checks. Drawn in
 * artboard px and kept the same size on screen at every zoom.
 */
export function PinsOverlay({ api, artboard }: { api: DesignApi; artboard: string }) {
  const nodeId = api.design.nodeId;
  const ui = useCommentsUi(nodeId);
  const { threads, numbers } = useShownThreads(nodeId);
  if (!pinsVisible(api)) return null;

  const board = api.design.artboards.find((item) => item.id === artboard);
  const size = board ? { width: board.tree.width ?? 0, height: board.tree.height ?? 0 } : null;
  const scale = counterScale(api.zoom);
  const here = threads.filter((thread) => thread.root.anchor?.artboard === artboard);
  const place = (anchor: CommentAnchor) => pinPoint(anchor, anchor.oid ? api.measure(artboard, anchor.oid) : null, size);

  const open = (thread: Thread) => {
    updateCommentsUi(nodeId, { active: thread.root.id, draft: null });
    if (api.rightPanel !== "comments") api.setRightPanel("comments");
  };

  return (
    <div className="pointer-events-none absolute inset-0">
      {here.map((thread) => {
        const point = place(thread.root.anchor!);
        const active = ui.active === thread.root.id;
        const resolved = isResolved(thread);
        const number = numbers.get(thread.root.id);
        return (
          <div key={thread.root.id} className="absolute origin-top-left" style={{ left: point.x, top: point.y, transform: `scale(${scale})` }}>
            <button
              type="button"
              aria-label={`Comment ${number ?? ""} by ${thread.root.author.name}${resolved ? ", resolved" : ""}`}
              title={number ? `#${number}` : undefined}
              // The canvas must not take this click as a new pin.
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                open(thread);
              }}
              // Pins sit on the design, whatever the app's theme, so their fills are the light ones (W109).
              className={cn(
                "pointer-events-auto absolute bottom-0 left-0 flex items-center justify-center rounded-full rounded-bl-[3px] font-bold outline-none transition-transform hover:scale-110",
                resolved
                  ? "size-5 border-[1.5px] border-[#E8E8EC] bg-white text-[#6B6B74] opacity-85"
                  : active
                    ? "size-7 border-2 border-white bg-primary text-[10px] text-primary-foreground shadow-[0_0_0_3px_color-mix(in_oklab,var(--primary)_25%,transparent),0_4px_10px_rgb(14_15_18/0.18)]"
                    : thread.root.agent
                      ? "size-[26px] border-2 border-white bg-[#FFF3EA] text-[#EA580C] shadow-[0_4px_10px_rgb(14_15_18/0.18)]"
                      : "size-[26px] border-2 border-white bg-[#F0ECFE] text-[10px] text-[#4A12E0] shadow-[0_4px_10px_rgb(14_15_18/0.18)]",
              )}
            >
              {resolved ? (
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={3} className="size-2.5" />
              ) : thread.root.agent && !active ? (
                <HugeiconsIcon icon={MagicWand01Icon} strokeWidth={2} className="size-3" />
              ) : (
                initials(thread.root.agent?.name ?? thread.root.author.name)
              )}
            </button>
          </div>
        );
      })}
      {ui.draft?.artboard === artboard ? (
        <div className="absolute origin-top-left" style={{ ...pointStyle(place(ui.draft)), transform: `scale(${scale})` }}>
          <span
            aria-hidden
            className="absolute bottom-0 left-0 flex size-7 items-center justify-center rounded-full rounded-bl-[3px] border-2 border-white bg-primary text-sm font-bold text-primary-foreground shadow-[0_0_0_3px_color-mix(in_oklab,var(--primary)_25%,transparent),0_4px_10px_rgb(14_15_18/0.18)]"
          >
            +
          </span>
        </div>
      ) : null}
    </div>
  );
}

const pointStyle = (point: { x: number; y: number }) => ({ left: point.x, top: point.y });
