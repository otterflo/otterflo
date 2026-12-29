import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ChatThread as Thread } from "@otterflo/ui/components/first-light";
import { cn } from "@otterflo/ui/lib/utils";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { WorkspaceStorageContext } from "@/lib/storage/workspace-storage";
import { ThemePanel, type GalleryTheme } from "@/routes/dev/gallery-kit";
import { MacWaitCard } from "@/features/runners/runs-on";
import { RunnerWaitNotice } from "@/features/runners/run-notice";
import { openingHref } from "@/shell/open-item";
import { AnswerRatingContext } from "./answer-actions";
import { CardOnPage } from "./card-on-page";
import { approvalIcon } from "./approval-card";
import { ChatThread } from "./chat-thread";
import { type ChatItems, ChatItemsContext } from "./item-cards/item-context";
import { FreshPill, WaitsPill } from "./message-scroller";
import { pendingApprovalFor, type RunState } from "./run-state";
import { RunView } from "./run-view";
import { ACTIVE, ALEX, CARDS, CHAT_ID, ENDS, galleryClient, gallerySession, galleryTree, HIDDEN_CARD, HISTORY, MADE, NOT_THEIRS, ORIGIN, OTTERFLO, replayAt, REPLAY_ENDS, replayWords, reply, SAM, SLUG, waitsFor, WAITING, WORDS, WORKSPACE_ID } from "./run-view-samples";
import { SharedChatContext } from "./shared-chat";
import { MessagesLoading } from "./thread-states";

/*
 * Development only (`/dev/run-view`, registered only in dev builds): a chat's messages in every state,
 * drawn by the app's own parts from made-up data (./run-view-samples.ts). `?show=` picks what: `run` (a
 * run from send to done, played), `waits` (the cards that wait), `theirs` (the same, as somebody else
 * in the chat sees them), `ends`, `made`, `people`, `words`. `?width=360` is how wide each chat is, and
 * `?theme=light` or `?theme=dark` draws one side only. Nothing here changes anything: an answer to a
 * card goes to a run the API doesn't know, and a click only says where it would lead.
 */

type Shown = Array<[name: string, chat: ReactNode]>;
const nothing = () => undefined;

/** One run, for `viewer`, as the chat draws it. */
function Run({ state, viewer = ALEX, denying = false, answer }: { state: RunState; viewer?: { userId: string }; denying?: boolean; answer?: string }) {
  const [denyingId, setDenyingId] = useState(denying ? (pendingApprovalFor(state, viewer.userId)?.id ?? null) : null);
  return (
    <RunView
      runId={state.runId}
      state={state}
      replies={answer ? [reply(state.runId, answer)] : []}
      fallbackAgent={OTTERFLO}
      workspaceId={WORKSPACE_ID}
      viewerId={viewer.userId}
      live={false}
      denyingId={denyingId}
      onDenyingChange={setDenyingId}
      openPath={nothing}
      onStartAgain={nothing}
      onStartElsewhere={nothing}
    />
  );
}

/** The real history, with people in it. */
function People() {
  return (
    <div className="flex h-[1500px] flex-col">
      <ChatThread
        workspaceId={WORKSPACE_ID}
        chatId={CHAT_ID}
        viewer={{ id: ALEX.userId, name: ALEX.name }}
        history={HISTORY}
        paging={{ loading: false, hasEarlier: false, loadingEarlier: false, loadEarlier: nothing, failed: null }}
        notes={[]}
        shared
        creator={SAM}
        createdAt={HISTORY[0]!.createdAt}
        readOnly={false}
        canActOnBranches={false}
        latest={null}
        agent={OTTERFLO}
        denyingId={null}
        onDenyingChange={nothing}
        openFile={nothing}
        openPath={nothing}
        onStartAgain={nothing}
        onStartElsewhere={nothing}
        waiting={WAITING}
        removing={new Set<string>()}
        onRemoveWaiting={nothing}
        queued={[
          { chatId: CHAT_ID, input: { content: "Then move the press list", agent: OTTERFLO }, error: "Otterflo can't be reached right now. Try again in a moment." },
          { chatId: CHAT_ID, input: { content: "And check the prices on the page", attachments: [{ nodeId: "a" }, { nodeId: "b" }], agent: OTTERFLO } },
        ]}
        onEditQueued={nothing}
        onRemoveQueued={nothing}
        onRetryQueued={nothing}
        asks={[
          { requestId: "r1", content: "Rebuild the pricing page", state: "waiting", reason: null },
          { requestId: "r2", content: "Draw all twelve posts again", state: "not_sent", reason: "Sam said no: let's wait for January's budget." },
        ]}
        onEditAsked={nothing}
      />
    </div>
  );
}

const onDesktop = { title: "Waiting for Alex's Mac", detail: "Paused at step 3 · picks up when it wakes" };
const offline = { title: "Waiting for Build server", detail: "offline 4 min · starts when it's back", deadline: "ends in 6 min if it stays offline", elapsed: 0.4, tone: "offline" as const };

const SHOWS: Record<string, { title: string; shared?: boolean; chats: () => Shown }> = {
  waits: {
    title: "Cards that wait for the reader",
    chats: () => [
      ...Object.entries(CARDS).map(([name, approval]): Shown[number] => [name, <Run state={waitsFor(approval)} />]),
      ["Saying no, with a reason", <Run state={waitsFor(CARDS["A command"]!)} denying />],
      ["Changing a plan", <Run state={waitsFor(CARDS["A plan"]!)} denying />],
      ["Hidden from the very person it waits for", <Run state={waitsFor(HIDDEN_CARD)} />],
      ["The page beside shows it whole", <CardOnPage approval={CARDS["A command"]!} icon={approvalIcon(CARDS["A command"]!, null)} viewerId={ALEX.userId} />],
      [
        "Out of sight, over the message box",
        <div className="flex flex-wrap gap-2">
          <WaitsPill side="above" asks="Run a command?" onClick={nothing} />
          <FreshPill onClick={nothing} />
        </div>,
      ],
    ],
  },
  theirs: {
    title: "The same cards, as Sam sees them in Alex's chat",
    shared: true,
    chats: () => [...Object.entries(CARDS).map(([name, approval]): Shown[number] => [name, <Run state={waitsFor(approval)} viewer={SAM} />]), ["Hidden from Sam", <Run state={waitsFor(HIDDEN_CARD)} viewer={SAM} />]],
  },
  ends: {
    title: "How a run ends, and what it waits for",
    chats: () => [
      ...Object.entries(ENDS).map(([name, state]): Shown[number] => [name, <Run state={state} />]),
      ...Object.entries(NOT_THEIRS).map(([name, state]): Shown[number] => [name, <Run state={state} viewer={SAM} />]),
      ["Its Mac is asleep", <MacWaitCard wait={onDesktop} choice onFinishInCloud={nothing} onWait={nothing} cloudCost="The cloud uses Acme's keys, so it costs Acme, not your plan." className="rounded-lg border-line-raised bg-card p-3" />],
      ["Its runner is offline", <RunnerWaitNotice wait={offline} runner={null} onStop={nothing} />],
      [
        "Its messages load",
        <div className="relative h-60">
          <MessagesLoading />
        </div>,
      ],
    ],
  },
  made: { title: "What an agent made or changed", chats: () => [["A card for each thing", <Run state={MADE} />]] },
  people: { title: "People, and messages that wait", shared: true, chats: () => [["A chat with others", <People />]] },
  words: { title: "Answers that try to break out", chats: () => Object.entries(WORDS).map(([name, state]) => [name, <Run state={state} />]) },
};

/** A run from send to done, three times as fast. */
function Replay({ from }: { from: number | null }) {
  const [seconds, setSeconds] = useState(from ?? 0);
  const [playing, setPlaying] = useState(from === null);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setSeconds((at) => at + 0.3), 100);
    return () => clearInterval(timer);
  }, [playing]);
  const over = seconds >= REPLAY_ENDS;
  useEffect(() => {
    if (over) setPlaying(false);
  }, [over]);
  const show = (at: number, play = false) => {
    setSeconds(at);
    setPlaying(play);
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => show(0, true)}>
          Replay
        </Button>
        {Object.entries({ Thinking: 3, "Ten at once": 20, "Asking you": 35, Writing: 48, Done: REPLAY_ENDS }).map(([name, at]) => (
          <Button key={name} size="sm" variant="outline" onClick={() => show(at)}>
            {name}
          </Button>
        ))}
      </div>
      <Run state={replayAt(seconds)} answer={over ? replayWords : undefined} />
    </div>
  );
}

function Chat({ name, width, shared, children }: { name: string; width: number; shared: boolean; children: ReactNode }) {
  return (
    <section data-chat={name} style={{ width }} className="flex min-w-0 flex-col gap-1.5">
      <h2 className="px-1 text-xs text-muted-foreground">{name}</h2>
      <div className="rounded-xl border border-border bg-background">
        <SharedChatContext value={{ shared, viewerId: ALEX.userId, creator: ALEX }}>
          {name === "A chat with others" ? (
            children
          ) : (
            // The app's own gutters.
            <div className="px-[clamp(12px,5%,24px)]">
              <Thread className="pt-5 pb-6">{children}</Thread>
            </div>
          )}
        </SharedChatContext>
      </div>
    </section>
  );
}

/** Acme's people, files and answers around what is drawn. A rating stays on the page. */
function Acme({ onOpen, children }: { onOpen: (href: string | null) => void; children: ReactNode }) {
  const [client] = useState(galleryClient);
  const [session] = useState(gallerySession);
  const items = useMemo<ChatItems>(
    () => ({ workspaceId: WORKSPACE_ID, place: { origin: ORIGIN, slug: SLUG }, chatId: null, open: (opening) => onOpen(openingHref(SLUG, opening)), tree: session.tree.getState() }),
    [session, onOpen],
  );
  return (
    <QueryClientProvider client={client}>
      <AnswerRatingContext value={() => Promise.resolve()}>
        <ActiveWorkspaceContext value={ACTIVE}>
          <WorkspaceStorageContext value={session}>
            <ChatItemsContext value={items}>{children}</ChatItemsContext>
          </WorkspaceStorageContext>
        </ActiveWorkspaceContext>
      </AnswerRatingContext>
    </QueryClientProvider>
  );
}

export function RunViewGallery() {
  const params = new URLSearchParams(globalThis.location?.search ?? "");
  const show = params.get("show") ?? "run";
  const width = Math.max(280, Number(params.get("width")) || 400);
  const at = params.has("at") ? Number(params.get("at")) || 0 : null;
  const only = params.get("theme");
  const themes: GalleryTheme[] = only === "light" || only === "dark" ? [only] : ["light", "dark"];
  const shown = SHOWS[show];
  const [opened, setOpened] = useState<string | null>(null);
  const chats: Shown = useMemo(() => shown?.chats() ?? [["From send to done", <Replay from={at} />]], [shown, at]);
  const link = (name: string) => {
    const next = new URLSearchParams(params);
    next.set("show", name);
    return `?${next}`;
  };
  return (
    <Acme onOpen={setOpened}>
      <div className="flex min-h-svh flex-col gap-4 bg-muted p-6">
        <nav aria-label="What to show" className="flex flex-wrap items-center gap-3 text-sm">
          <h1 className="mr-2 text-lg font-semibold">{shown?.title ?? "A run, from send to done"}</h1>
          {["run", ...Object.keys(SHOWS)].map((name) => (
            <a key={name} href={link(name)} aria-current={name === show ? "page" : undefined} className={cn("text-link", name === show && "underline")}>
              {name}
            </a>
          ))}
          {opened ? <span className="text-xs text-muted-foreground">Opens {opened}</span> : null}
        </nav>
        {themes.map((theme) => (
          <ThemePanel key={theme} theme={theme}>
            <div className="flex flex-wrap items-start gap-6">
              {chats.map(([name, chat]) => (
                <Chat key={name} name={name} width={width} shared={Boolean(shown?.shared)}>
                  {chat}
                </Chat>
              ))}
            </div>
          </ThemePanel>
        ))}
      </div>
    </Acme>
  );
}
