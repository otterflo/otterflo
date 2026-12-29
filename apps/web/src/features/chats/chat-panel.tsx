import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ShortcutScope, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { canManageWorkspace } from "@/features/settings/permissions";
import { ChatBudgetNote } from "@/features/spend/ask";
import { isReadableDecision } from "@/features/swarms/decision-card";
import { chatsListQuery } from "./api";
import { useAbout, useChatFolder } from "./beside/about";
import { columnBox, type ColumnBox } from "./beside/box";
import { useStopKey } from "./beside/keys";
import { chatElsewhere, chatMade, showChat, wroteIn } from "./beside/moves";
import { newChat } from "./beside/new-chat";
import { NEW_CHAT } from "./beside/place";
import { useChatFound } from "./beside/use-chat-found";
import { useWaitingCards } from "./card-clicks";
import { chatName } from "./chat-actions";
import { ChatHeader } from "./chat-header";
import { ChatThread } from "./chat-thread";
import { Composer } from "./composer";
import { errorText } from "./format";
import { ChatItemsChatContext } from "./item-cards/item-context";
import { chatKeyDecision } from "./keys";
import { useKnowledgeNotes } from "./knowledge-notes";
import { NoAccess, NoAccessHeader } from "./no-access";
import { PeopleDialog } from "./people-dialog";
import { pendingApprovalFor, pendingApprovals } from "./run-state";
import { SendRefusalNote } from "./send-refusal";
import { SessionSplit } from "./session/session-split";
import { ShareDialog } from "./share-dialog";
import { SharedChatContext } from "./shared-chat";
import { titleFromMessage } from "./timeline";
import { useChatComposer } from "./use-chat-composer";
import { useOpenChat } from "./use-open-chat";
import { useRunsStore } from "./use-runs";
import { ViewOnlyBar } from "./view-only-bar";

/*
 * The chat on screen, beside the page or alone (./beside/chat-beside.tsx keeps one, for the whole
 * app): the header, the messages (./chat-thread.tsx) and the message box, on the chat
 * ./use-open-chat.ts reads and the box ./use-chat-composer.ts fills. The dialogs, the approval keys,
 * ⌘. and a run's steps are here. What becomes of a chat that can't be opened: ./beside/use-chat-found.ts.
 */

export function ChatPanel({ chatId, alone }: { /** Null: a new chat. */ chatId: string | null; /** It has the whole width: no page beside it. */ alone: boolean }) {
  const { me, workspace } = useActiveWorkspace();
  const workspaceId = workspace.id;
  const store = useRunsStore();
  const tree = useTreeState();
  const platform = useKbdPlatform();
  const opener = useOpenItem();
  const pane = useRef<HTMLElement>(null);

  const open = useOpenChat(workspaceId, chatId);
  const { chat, refusal, history, latest, run, running, sharing: chatSharing, owns, readOnly } = open;
  const [people, setPeople] = useState(false);
  const [sharing, setSharing] = useState(false);
  const openPeople = () => (owns ? setSharing(true) : setPeople(true));
  const box = useChatComposer({
    workspaceId,
    chat: open,
    onChatMade: (id) => chatMade(id, workspaceId),
    onSending: (id) => wroteIn(id, workspaceId),
    onSent: (id) => wroteIn(id, workspaceId, chatId === null),
    onShare: openPeople,
    inPanel: true,
    about: useAbout(),
    focusId: useChatFolder(),
  });
  // Hidden parts name folders by their team's icon (./hidden-line.tsx reads the teams from here).
  useQuery({ ...teamsQuery(workspaceId), staleTime: 60_000 });

  // A decision card takes its own keys, inside it: a choice, or Merge (features/swarms/decision-card.tsx).
  const waitingOnMe = pendingApprovalFor(run, me.user.id);
  const myApproval = waitingOnMe && !isReadableDecision(waitingOnMe) ? waitingOnMe : null;
  const [denyingId, setDenyingId] = useState<string | null>(null);
  // Another chat: nothing half-done carries over.
  useEffect(() => setDenyingId(null), [chatId]);
  // Whether the composer holds a message, and until when it did: then the card's keys below aren't for the card.
  const writing = useRef({ now: false, until: 0 });
  const onWriting = useCallback(
    (value: boolean) => {
      writing.current = { now: value, until: performance.now() };
      // One with something in it, dictation too, comes along to the next section, however it came here.
      if (!chatId) newChat.setBusy(value);
    },
    [chatId],
  );
  // Since when the same cards wait: a key pressed as one arrives, or again once one is answered, isn't an answer to the next. Nor is a click on its way.
  const { standing, onClickCapture } = useWaitingCards(pendingApprovals(run));

  // A file named in the chat opens where it belongs, with this chat beside it (shell/open-item.ts).
  const openFile = useCallback((nodeId: string) => opener.openNode(nodeId, { chat: chatId ?? NEW_CHAT }), [opener, chatId]);
  const openPath = useCallback(
    (path: string) => {
      const node = tree.loaded ? nodeAtPath(tree, path) : undefined;
      if (node) openFile(node.id);
      else toast("That file isn't in the workspace anymore.");
    },
    [tree, openFile],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The composer took it: ⌘↵ sent the message.
    if (event.defaultPrevented) return;
    // ⌘↵, ⌥⌘↵ and ⌘⌫ reach the waiting card from anywhere in the chat, such as an empty composer.
    // A card hidden from the person takes Deny (⌘⌫) only: `canAllow` keeps Allow off.
    if (!myApproval || run.deciding[myApproval.id]) return;
    const decision = chatKeyDecision(event.nativeEvent, {
      approval: myApproval,
      run: run.run,
      target: event.target as Element,
      chat: event.currentTarget,
      platform,
      writing: writing.current,
      standing: standing.current,
    });
    if (!decision) return;
    event.preventDefault();
    event.stopPropagation();
    if (decision === "deny") {
      setDenyingId(myApproval.id);
      return;
    }
    store
      .decide(latest!, myApproval.id, decision, { by: { userId: me.user.id, name: me.user.name } })
      .catch((error: unknown) => toast.error("Couldn't answer", { description: errorText(error) }));
  };

  // What Otterflo remembered and the skills agents saved here, as lines in the timeline (./knowledge-notes.tsx).
  const notes = useKnowledgeNotes(chatId ? { chatId } : null, running);
  const firstMessage = history.find((message) => message.role === "user");
  // The list of chats has its name before the chat itself is here.
  const listed = useQuery({ ...chatsListQuery(workspaceId), enabled: Boolean(chatId), select: (chats) => chats.find((each) => each.id === chatId)?.title }).data;
  const title = !chatId ? "New chat" : (chat?.title ?? listed ?? (firstMessage ? titleFromMessage(firstMessage.content) : chat ? "New chat" : ""));

  // Out of reach: it isn't there, or isn't theirs. Anything else that kept it from loading may pass.
  const answer = refusal && isApiError(refusal.error) ? refusal.error.status : null;
  const status = answer === 403 || answer === 404 ? answer : null;
  const outOfReach = status !== null;
  useChatFound({ chatId, alone, name: chat && !refusal ? chatName(chat) : null, status });
  const { elsewhere } = open;
  useEffect(() => {
    if (chatId && elsewhere) chatElsewhere(chatId, me.workspaces.find((each) => each.id === elsewhere)?.slug);
  }, [chatId, elsewhere]);

  useStopKey({ running, stop: open.stop, blocked: open.stopDisabledReason !== null });
  // What a page sends goes through this box, to the agent: someone asked it at a thing (./beside/use-ask-here.ts).
  useHandedOut({
    chat: chatId ?? NEW_CHAT,
    ready: box.ready && (chatId === null || chat !== undefined),
    readOnly,
    send: (message) => box.send({ ...message, forAgent: true }),
  });

  // A run's steps open over the chat, or beside it where it is wide enough (session/session-split.tsx).
  // Items named in its answers open beside this chat (./item-cards).
  return (
    <ShortcutScope
      render={<section ref={pane} data-pane="chat" aria-label={title ? `Chat: ${title}` : "Chat"} />}
      onKeyDown={onKeyDown}
      onClickCapture={onClickCapture}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background outline-none"
    >
      <ChatItemsChatContext value={refusal ? null : chatId}>
        <SessionSplit chatId={refusal ? null : chatId} latestRunId={latest} workspaceId={workspaceId} viewerId={me.user.id}>
          <SharedChatContext.Provider value={chatSharing.context}>
            {outOfReach ? (
              <NoAccessHeader notFound={status === 404} alone={alone} onNewChat={() => showChat(NEW_CHAT)} />
            ) : (
              <ChatHeader
                chatId={chatId}
                chat={chat ?? null}
                title={title}
                rename={chatSharing.rename}
                owns={owns}
                members={chatSharing.members}
                sharedBy={chatSharing.sharedBy}
                onPeople={openPeople}
                agent={box.agent}
                working={running}
                runActivity={`${latest ?? ""}:${running ? "on" : "off"}`}
                alone={alone}
              />
            )}

            {refusal && chatId ? (
              <NoAccess chatId={chatId} error={refusal.error} onNewChat={() => showChat(NEW_CHAT)} />
            ) : (
              <>
                <ChatThread
                  workspaceId={workspaceId}
                  chatId={chatId}
                  viewer={me.user}
                  history={history}
                  paging={open.paging}
                  notes={notes}
                  shared={chatSharing.shared}
                  creator={chatSharing.creator}
                  createdAt={chat?.createdAt ?? null}
                  readOnly={readOnly}
                  canActOnBranches={!readOnly && (owns || canManageWorkspace(workspace.role))}
                  latest={latest}
                  agent={box.agent}
                  denyingId={denyingId}
                  onDenyingChange={setDenyingId}
                  openFile={openFile}
                  openPath={openPath}
                  onStartAgain={box.startAgain}
                  onStartElsewhere={box.startElsewhere}
                  waiting={open.waiting}
                  removing={open.removing}
                  onRemoveWaiting={(message) => void open.removeWaiting(message)}
                  queued={open.queue}
                  onEditQueued={box.editQueued}
                  onRemoveQueued={open.removeQueued}
                  onRetryQueued={box.retryQueued}
                  asks={box.asks}
                  onEditAsked={box.putBack}
                />

                <div className="shrink-0 px-4 pb-4">
                  <div className="mx-auto w-full max-w-[720px]">
                    {readOnly ? null : <ChatBudgetNote {...box.budgetNote} />}
                    {!readOnly && box.refusal ? (
                      <SendRefusalNote key={`${chatId ?? "new"}:${box.refusal.text}`} refusal={box.refusal} email={me.user.email} onDismiss={box.dismissRefusal} />
                    ) : null}
                    {readOnly && chatId ? (
                      // W32: someone the chat is shared with to view reads; asking for reply goes to its creator.
                      <ViewOnlyBar chatId={chatId} creatorName={chatSharing.creator?.name ?? null} />
                    ) : (
                      <Composer {...box.composer} onWriting={onWriting} />
                    )}
                  </div>
                </div>
              </>
            )}

            {chatId && !outOfReach ? (
              <PeopleDialog open={people} onOpenChange={setPeople} chatId={chatId} chatTitle={title || "Chat"} workspaceId={workspaceId} viewerId={me.user.id} />
            ) : null}
            {open.stopDialog}
            {chatId && !outOfReach ? (
              <ShareDialog open={sharing} onOpenChange={setSharing} chatId={chatId} chatTitle={title || "Chat"} workspaceId={workspaceId} viewerId={me.user.id} />
            ) : null}
          </SharedChatContext.Provider>
        </SessionSplit>
      </ChatItemsChatContext>
    </ShortcutScope>
  );
}

/** Lets the pages send through this box while it is on screen. */
function useHandedOut(box: ColumnBox) {
  const latest = useRef(box);
  latest.current = box;
  useEffect(() => {
    columnBox.set({ ...box, send: (message) => latest.current.send(message) });
  }, [box.chat, box.ready, box.readOnly]);
  useEffect(() => () => columnBox.set(null), []);
}
