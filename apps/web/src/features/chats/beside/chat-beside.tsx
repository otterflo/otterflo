import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode, type RefObject } from "react";
import { CatchBoundary, useRouter } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { HeaderButton, PageHeader } from "@otterflo/ui/components/page-header";
import { ResizeHandle } from "@otterflo/ui/components/resize-handle";
import { Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useRegisterLayout, type LayoutPreset } from "@/shell/layout-store";
import { tryAgain } from "@/shell/no-page";
import {
  LeadingPanelToggle,
  PageToolsContext,
  PaneSide,
  useLeadingPadding,
  WindowControlsSlot,
  WindowDragRow,
  windowDragRegion,
  type PageToolsPlace,
} from "@/shell/window-chrome";
import { CloseButton, HeaderRow } from "../chat-header";
import { ChatPanel } from "../chat-panel";
import { useOthersMessages } from "../others-messages";
import { DEFAULT_CHAT_SIDE, otherSide, swappedOf, useChatSide } from "./chat-side";
import { useChatWidth } from "./chat-width";
import { column, useColumn, type Guest } from "./column";
import { BeforeHidden, useKeptKeyboard } from "./keep-keyboard";
import { useColumnKeys } from "./keys";
import { canGoBackToPage, showLayout } from "./moves";
import { PageTools } from "./page-tools";
import { CHAT_WIDTH, clampChatWidth, PAGE_WIDTH, pageLeast } from "./panes";
import { NEW_CHAT } from "./place";
import { beforeScrollsBack } from "./route";
import { useChatBeside } from "./use-chat-beside";
import { usePanes } from "./use-panes";
import { usePlace } from "./use-place";
import { useWatchedChats } from "./watch";

/*
 * The chat beside the page, for the whole app (shell/app-frame.tsx mounts it once, around the
 * pages). It is never built anew as you move: the page changes in its own part of the window and
 * the chat stays, with what is typed in it and where it is scrolled. The page is only hidden while
 * the chat has the whole width, so it goes on where it was. A chat that closes is taken away; its
 * words are in its draft (../drafts.ts). Which chat it is comes from the address (./place.ts); who
 * gives way in a narrow window from ./panes.ts.
 */

export function ChatBeside({ children }: { children: ReactNode }) {
  const { workspace } = useActiveWorkspace();
  const place = usePlace();
  const { chat, alone, visible } = useChatBeside();
  const { guest } = useColumn();
  const [side, setSide] = useChatSide(workspace.id);
  const [width, setWidth] = useChatWidth(workspace.id);
  const chats = useWatchedChats();
  useOthersMessages(workspace.id, chats);
  const frame = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);

  // Something lent the chat's place is there without a chat too.
  const inColumn = chat !== null || guest !== null;
  const { page, covered } = usePanes({ chat: inColumn, page: place.page, chatWidth: width, panelOpen: false, panelWidth: 0 });
  const both = inColumn && page;
  const atRight = swappedOf(side);

  const { chatGoes, pageGoes } = useKeptKeyboard(pane, main);
  useKeptScroll(pane);
  useColumnKeys({ visible, closes: place.page || place.section === "files", listed: (id) => chats?.some((each) => each.id === id) ?? false });
  useRegisterLayout(
    [],
    layoutsOf({
      chat: chat !== null,
      page: place.page,
      both: place.page ? !place.homePage : canGoBackToPage(),
      atRight,
      swap: () => setSide(otherSide),
      reset: () => {
        setSide(DEFAULT_CHAT_SIDE);
        setWidth(null);
      },
    }),
  );

  // Dragging the line: the widths are the frame's, so the messages aren't drawn again on the way.
  const dragged = useRef<number | null>(null);
  const fits = (wanted: number) => Math.max(CHAT_WIDTH.min, Math.min(clampChatWidth(wanted), (frame.current?.clientWidth ?? Infinity) - PAGE_WIDTH.byHand));
  const onResize = (delta: number) => {
    const { current } = frame;
    if (!current || !pane.current) return;
    // Where the pointer is, also past the ends: the line waits there until it comes back.
    dragged.current = (dragged.current ?? pane.current.getBoundingClientRect().width + 1) + (atRight ? -delta : delta);
    current.style.setProperty("--chat", `${fits(dragged.current)}px`);
    current.style.setProperty("--page", `${PAGE_WIDTH.byHand}px`);
  };
  const onResizeEnd = () => {
    if (dragged.current !== null) setWidth(fits(dragged.current));
    dragged.current = null;
  };

  const edge = (atRight ? "right" : "left") as "left" | "right";
  return (
    <div
      ref={frame}
      className={cn("relative flex min-h-0 min-w-0 flex-1", atRight && "flex-row-reverse")}
      style={{ "--chat": `${width}px`, "--page": `${pageLeast(width)}px` } as CSSProperties}
    >
      <div
        ref={pane}
        hidden={!inColumn}
        // Its message box is at the bottom right of the window, where notes come up (styles.css).
        data-toasts-above={inColumn && chat !== null && (!both || atRight) ? "" : undefined}
        className={cn(
          "flex min-h-0 flex-col bg-background",
          // In a window too narrow for both, the chat lies over the page until it is closed.
          covered ? "absolute inset-0 z-10" : cn("relative", page ? "min-w-[319px] flex-[0_1_calc(var(--chat)-1px)]" : "min-w-0 flex-1"),
        )}
      >
        <PageToolsContext value={null}>
          <PaneSide side={both ? edge : "both"}>
            {chat !== null ? (
              <ChatPart onGoes={chatGoes} inert={guest !== null} className="flex min-h-0 min-w-0 flex-1 flex-col">
                {/* Another workspace's chat is another column. */}
                <CatchBoundary key={workspace.id} getResetKey={() => chat} errorComponent={ChatFailed}>
                  <ChatPanel chatId={chat === NEW_CHAT ? null : chat} alone={alone} />
                </CatchBoundary>
              </ChatPart>
            ) : null}
            {guest ? <GuestPane guest={guest} /> : null}
          </PaneSide>
        </PageToolsContext>
      </div>
      <ResizeHandle
        hidden={!both}
        label="Resize the chat"
        value={width}
        min={CHAT_WIDTH.min}
        max={CHAT_WIDTH.max}
        onResize={onResize}
        onResizeEnd={onResizeEnd}
        onReset={() => setWidth(null)}
      />
      <main
        ref={main}
        hidden={!page && !covered}
        inert={covered}
        // Covered: nothing on it stands above the chat, such as an agent's mark on a page's line.
        className={cn("flex flex-1 flex-col outline-none", covered && "isolate", both ? "min-w-[clamp(360px,calc(100%-320px),var(--page))]" : "min-w-0")}
      >
        <BeforeHidden shown={page} tell={pageGoes} />
        <PaneSide side={!both ? "both" : atRight ? "left" : "right"}>
          <PageInFrame>{children}</PageInFrame>
        </PaneSide>
      </main>
    </div>
  );
}

/** The chat, while there is one. `onGoes` hears that it closes before it is taken away. */
function ChatPart({ onGoes, ...props }: { onGoes: (part: HTMLElement | null) => void } & ComponentProps<"div">) {
  const part = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => () => onGoes(part.current), [onGoes]);
  return <div ref={part} {...props} />;
}

const TOOLS = <PageTools />;
/** The frame's own row doesn't count as the page's. */
const FRAME_ROW: PageToolsPlace = { tools: TOOLS, onRow: () => () => undefined };

/**
 * The page, with the chat's part for its top row. One without a top row, such as a thing that isn't
 * there any more, gets one here: the way back to the chat, or × for the page, is on every page.
 */
function PageInFrame({ children }: { children: ReactNode }) {
  // Null until the page's own row had its chance to say that it is there.
  const [rows, setRows] = useState<number | null>(null);
  const place = useMemo<PageToolsPlace>(
    () => ({
      tools: TOOLS,
      onRow: () => {
        setRows((count) => (count ?? 0) + 1);
        return () => setRows((count) => (count ?? 1) - 1);
      },
    }),
    [],
  );
  useLayoutEffect(() => setRows((count) => count ?? 0), []);
  return (
    <>
      {rows === 0 ? (
        <PageToolsContext value={FRAME_ROW}>
          <WindowDragRow />
        </PageToolsContext>
      ) : null}
      <PageToolsContext value={place}>{children}</PageToolsContext>
    </>
  );
}

/**
 * The chat couldn't be drawn. Its place says so, and the page and the rest stay: the chat is in the
 * address, so without this every try to load the app again would fail with it.
 */
function ChatFailed() {
  const { alone } = useChatBeside();
  return (
    <section data-pane="chat" aria-label="Chat" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <HeaderRow>
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">Chat</h2>
        {alone ? null : <CloseButton />}
        <WindowControlsSlot />
      </HeaderRow>
      <Failed />
    </section>
  );
}

const Failed = () => (
  <EmptyState
    as="h3"
    title="Something went wrong"
    action={
      <Button size="page" variant="outline" onClick={tryAgain}>
        Try again
      </Button>
    }
  />
);

/** What has the chat's place for a moment: its name, × to give the place back, and what it shows. */
function GuestPane({ guest }: { guest: Guest }) {
  const paddingLeft = useLeadingPadding(16);
  const pane = useRef<HTMLElement>(null);
  // The cursor was in the chat, which can't be reached now: it comes here, and goes back after.
  useLayoutEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (before === null || before === document.body || before.closest("[inert]")) pane.current?.focus({ preventScroll: true });
    return () => {
      if (pane.current?.contains(document.activeElement) && before?.isConnected) requestAnimationFrame(() => before.focus({ preventScroll: true }));
    };
  }, []);
  return (
    <section
      ref={pane}
      data-pane="guest"
      tabIndex={-1}
      aria-label={guest.title}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        column.giveBack();
      }}
      className="absolute inset-0 z-20 flex flex-col bg-background outline-none"
    >
      <PageHeader
        {...windowDragRegion()}
        style={{ paddingLeft }}
        actions={
          <>
            <HeaderButton label="Close" icon={Cancel01Icon} onClick={column.giveBack} />
            <WindowControlsSlot />
          </>
        }
      >
        <LeadingPanelToggle />
        {guest.icon ? <HugeiconsIcon icon={guest.icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0" /> : null}
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{guest.title}</h2>
      </PageHeader>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <CatchBoundary getResetKey={() => guest} errorComponent={Failed}>
          {guest.content}
        </CatchBoundary>
      </div>
    </section>
  );
}

/** The layouts of the workspace's menu, the same on every page. None for a chat alone with no page to go back to. */
function layoutsOf({ chat, page, both, atRight, swap, reset }: { chat: boolean; page: boolean; /** They can be on screen together. */ both: boolean; atRight: boolean; swap: () => void; reset: () => void }): LayoutPreset[] {
  if (!both) return [];
  return [
    { id: "both", label: "Chat and page", panes: atRight ? ["page", "chat"] : ["chat", "page"], active: chat && page, select: () => showLayout("both") },
    { id: "page", label: "Page only", panes: ["page"], active: !chat, select: () => showLayout("page") },
    { id: "chat", label: "Chat only", panes: ["chat"], active: chat && !page, select: () => showLayout("chat") },
    { id: "swap", label: "Swap sides", panes: atRight ? ["chat", "page"] : ["page", "chat"], active: false, select: swap },
    { id: "reset", label: "Reset layout", panes: ["chat", "page"], active: false, select: reset },
  ];
}

/**
 * The router puts everything back where it was scrolled on the entry you come to, the chat too. The
 * chat never left the screen: it stays where it is.
 */
function useKeptScroll(pane: RefObject<HTMLElement | null>): void {
  const router = useRouter();
  useEffect(() => {
    const element = pane.current;
    if (!element) return;
    const scrolled = new Set<Element>();
    const onScroll = ({ target }: Event) => target instanceof Element && scrolled.add(target);
    element.addEventListener("scroll", onScroll, { capture: true, passive: true });
    let places: [Element, number][] = [];
    const before = beforeScrollsBack(() => {
      places = [...scrolled].filter((each) => each.isConnected || !scrolled.delete(each)).map((each) => [each, each.scrollTop]);
    });
    // After the router's own, which is subscribed as the app starts.
    const after = router.subscribe("onRendered", () => {
      for (const [each, top] of places) if (each.scrollTop !== top) each.scrollTop = top;
      places = [];
    });
    return () => {
      element.removeEventListener("scroll", onScroll, { capture: true });
      before();
      after();
    };
  }, [router, pane]);
}
