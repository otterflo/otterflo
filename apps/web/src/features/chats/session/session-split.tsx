import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { useRegisterLayout } from "@/shell/layout-store";
import { SplitView } from "@/shell/split-view";
import { SessionPanel } from "./session-panel";

/*
 * Where a run's session opens (W47, as the founder decided): in a panel at the right of the chat,
 * so a long session never pushes the conversation down. A chat too narrow for both (beside the
 * files) has the session over it, and a narrow screen has it full screen. ⌘⇧S opens and closes
 * the newest run's session.
 */

export interface SessionControls {
  /** The run whose session is open, or null. */
  runId: string | null;
  open(runId: string): void;
  /** Opens the run's session, or closes it when it is the one open. */
  toggle(runId: string): void;
  close(): void;
}

const SessionContext = createContext<SessionControls | null>(null);

/** The session panel's controls, inside a chat; null outside one. */
export function useSessionPanel(): SessionControls | null {
  return useContext(SessionContext);
}

/** Below this width the chat and the session don't fit side by side. */
export const SIDE_BY_SIDE_MIN_WIDTH = 760;
const NARROW_SCREEN = "(max-width: 767px)";

function subscribeNarrow(listener: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const query = window.matchMedia(NARROW_SCREEN);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
const narrowScreen = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(NARROW_SCREEN).matches : false);

export function SessionSplit({
  chatId,
  latestRunId,
  workspaceId,
  viewerId,
  openPath,
  layoutButton = false,
  children,
}: {
  /** On the Chats page: the session's button in the chat header (W78c). Not beside the files. */
  layoutButton?: boolean;
  chatId: string | null;
  /** The chat's newest run, which ⌘⇧S opens. */
  latestRunId: string | null;
  workspaceId: string;
  viewerId: string;
  openPath: (path: string) => void;
  children: ReactNode;
}) {
  // The open session belongs to its chat: another chat starts with none.
  const [open, setOpen] = useState<{ chatId: string | null; runId: string } | null>(null);
  const runId = open && open.chatId === chatId ? open.runId : null;
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const fullScreen = useSyncExternalStore(subscribeNarrow, narrowScreen, () => false);

  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(element);
    setWidth(element.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, []);

  const controls = useMemo<SessionControls>(
    () => ({
      runId,
      open: (id) => setOpen({ chatId, runId: id }),
      toggle: (id) => setOpen((previous) => (previous && previous.chatId === chatId && previous.runId === id ? null : { chatId, runId: id })),
      close: () => setOpen(null),
    }),
    [runId, chatId],
  );

  // The chat header's session button opens the newest run's session, as ⌘⇧S does.
  useRegisterLayout(
    latestRunId || runId
      ? [
          {
            // The newest run is in the id, so a new run re-registers the button with it.
            id: `session:${latestRunId ?? runId}`,
            label: "Session",
            place: "right",
            open: runId !== null,
            shortcut: "mod+shift+s",
            toggle: () => {
              if (runId) controls.close();
              else if (latestRunId) controls.open(latestRunId);
            },
          },
        ]
      : [],
    [],
    layoutButton,
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    if (matchesShortcut(event.nativeEvent, "mod+shift+s")) {
      if (!latestRunId && !runId) return;
      event.preventDefault();
      if (runId) controls.close();
      else if (latestRunId) controls.open(latestRunId);
    } else if (event.key === "Escape" && runId && (event.target as HTMLElement).closest?.("[data-session-panel]")) {
      event.preventDefault();
      controls.close();
    }
  };

  const sideBySide = !fullScreen && (width === 0 || width >= SIDE_BY_SIDE_MIN_WIDTH);
  const panel = runId ? (
    <SessionPanel
      key={runId}
      runId={runId}
      workspaceId={workspaceId}
      viewerId={viewerId}
      openPath={openPath}
      onClose={controls.close}
      covering={!sideBySide}
    />
  ) : null;

  return (
    <SessionContext value={controls}>
      <div ref={container} className="relative flex min-h-0 min-w-0 flex-1" onKeyDown={onKeyDown}>
        <SplitView
          primary={children}
          secondary={sideBySide ? (panel ?? undefined) : undefined}
          storageKey="chat-session"
          defaultWidth={400}
          minWidth={320}
          minPrimaryWidth={420}
          label="Resize the steps"
        />
        {panel && !sideBySide ? (
          <div className={cn("z-30 flex flex-col bg-background", fullScreen ? "fixed inset-0" : "absolute inset-0")}>{panel}</div>
        ) : null}
      </div>
    </SessionContext>
  );
}
