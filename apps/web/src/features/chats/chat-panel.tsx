import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { personKey } from "@/lib/person-storage";
import { useNavigate } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Button } from "@otterflo/ui/components/button";
import { AgentReply, ChatThread, UserMessage as UserBubble } from "@otterflo/ui/components/first-light";
import { ShortcutScope, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Cancel01Icon, Clock01Icon, HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import { isEditableTarget } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { queryKeys } from "@/lib/api/queries";
import type { ChatFile, Message } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { isStringArray, readStored, useStoredState, writeStored } from "@/lib/local-storage";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, nodeAtPath } from "@/lib/tree/tree-state";
import type { ChatPanelProps } from "@/shell/slots";
import { agentDisplayName, isBuiltInAgent, type AgentEntry } from "@/lib/agents";
import { effortPickIn, effortPickLeft, effortPickMade, pickEffort, restartModel, type EffortPick } from "@/lib/effort";
import { at } from "@/lib/links";
import { useRunners } from "@/features/runners/api";
import { useMyMacs } from "@/features/runners/macs-api";
import type { Where } from "@/features/runners/types";
import { asWhere, canStartSomewhere, settleWhere, whereInput, whereOfSandbox, whereOptions } from "@/features/runners/where";
import { isPlaceWhere, ownPlan, settlePlace, startWhere, type PlacePick } from "@/features/run-locations/choices";
import { usePlaceChoices } from "@/features/run-locations/use-place-choices";
import { displayName, fileRole } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { ChatBranchStrip } from "@/features/github/chat-branches";
import { agentSettingsQuery, modelProvidersQuery, workspaceAgentsQuery } from "@/features/settings/api";
import { meSettingsQuery } from "@/features/settings/me-settings";
import { canManageWorkspace } from "@/features/settings/permissions";
import { ChatAskedMessages, ChatBudgetNote, noteBudgetRefusal, useChatAsks } from "@/features/spend/ask";
import { toastIncludedSpent } from "@/features/spend/included";
import { budgetNotes } from "@/features/spend/budget-notes";
import { chatHistory, chatKeys, chatQuery, chatsApi, chatsListQuery, messagePagesQuery, updateNewestMessages } from "./api";
import { ChatFileChip } from "./chat-file-chip";
import { canAllow, goesOut, offersAlwaysAllow } from "./approval-text";
import { ChatHeader } from "./chat-header";
import { RoutineMessage } from "@/features/routines/chat-message";
import { isRoutineMessage } from "@/features/routines/messages";
import { LoadEarlier, PersonMessage, QueuedPersonMessage, StartOfHistory } from "./chat-lines";
import { MessageAnswerActions } from "./answer-actions";
import { ChatMarkdown } from "./chat-markdown";
import { ChatItemsChatContext } from "./item-cards/item-context";
import { HiddenAnswer } from "./hidden-line";
import { NoAccess, NoAccessHeader } from "./no-access";
import { shownRefusal } from "./no-access-view";
import { PeopleDialog } from "./people-dialog";
import { Composer, type ComposerSubmit, type PickerChoice } from "./composer";
import { takeNewChatSend, takeNewChatText, type NewChatSend } from "./new-chat-text";
import { useWaitingCards } from "./card-clicks";
import { approvalKeyDecision, mayAnswerCard } from "./keys";
import { useModelFavorites } from "./favorites";
import { modeBlocked, modeInput, offeredModes, takesAsk, useChatMode, type ChatMode, type ModeContext } from "./mode";
import { pickedRowKey, pickerRows, triggerLabel } from "./model-list";
import { chatAgents, modelChoices, pickAgent } from "./picker";
import { planFirstBlocked, planFirstInput } from "./plan-first";
import { chatFocusApi, chatFocusOf, knowsChatFocus, type ChatFocus, type ChatWithFocus } from "./focus-api";
import type { FocusChoice } from "./focus-chip";
import type { AccessChoice } from "./tools-menu";
import type { ModeChoice } from "./mode-chip";
import { whereShown, type WhereChoice } from "./where-chip";
import { canStopRun, isRunActive, pendingApprovalFor, pendingApprovals, stopBlock, whoCanStop } from "./run-state";
import { useRunStopConfirm } from "@/features/swarms/stop-confirm";
import { isReadableDecision } from "@/features/swarms/decision-card";
import { ChatRun } from "./session/chat-run";
import { SessionSplit } from "./session/session-split";
import { flushQueued, isBusy, messageQueue, postChatMessage, type SendContext, type SendInput } from "./send";
import { canRemoveWaiting, deliveriesChanged, sendRoute, sendsIntoRun, waitingMessages, type DeliveryMode } from "./run-messages";
import { WaitingMessage } from "./sent-while-working";
import { SendRefusalNote, sendRefusalOf } from "./send-refusal";
import { ShareDialog } from "./share-dialog";
import { SharedChatContext } from "./shared-chat";
import { KnowledgeNoteLine, useKnowledgeNotes, type KnowledgeNote } from "./knowledge-notes";
import { chatRunId, chatTimeline, titleFromMessage, withNotes } from "./timeline";
import { useChatSharing } from "./use-chat-sharing";
import { useRun, useRunsStore } from "./use-runs";
import { ViewOnlyBar } from "./view-only-bar";

/*
 * The chat (W04 to W07): the files workbench's chat column (the `chatPanel` slot) and the Chats
 * page's main view. The header, the history with each run as it happens, and the composer.
 */

// The composer and reading column share their gutters when a file or a session changes the pane width.
const GUTTERS = "px-[clamp(12px,5%,24px)]";

const isString = (value: unknown): value is string => typeof value === "string";
const isModelMemory = (value: unknown): value is Record<string, string> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.values(value as object).every(isString);

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Try again.";
}

export function ChatPanel({
  workspaceId,
  activeFile,
  openFile,
  chatId,
  setChatId,
  where = "files",
  tabs,
  onChatGone,
  onSent,
}: ChatPanelProps & {
  /** Beside the files (the workbench's column) or on the Chats page, wider and with a page scope. */
  where?: "files" | "chats";
}) {
  const { me, workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const store = useRunsStore();
  const tree = useTreeState();
  const platform = useKbdPlatform();
  const queue = messageQueue(workspaceId);

  const chat = useQuery({
    ...chatQuery(chatId ?? ""),
    enabled: Boolean(chatId),
    retry: false,
    // A chat the person can't open asks again now and then, so an approved request opens it (W46).
    refetchInterval: (query) => (isApiError(query.state.error) && query.state.error.status === 403 ? 15_000 : false),
  });
  // The last refusal, kept on screen while the chat is asked for again (./no-access-view.ts).
  const [lastRefusal, setLastRefusal] = useState<{ chatId: string; error: unknown } | null>(null);
  if (chatId && chat.isError && (lastRefusal?.chatId !== chatId || lastRefusal.error !== chat.error)) {
    setLastRefusal({ chatId, error: chat.error });
  }
  const refusal = shownRefusal(chat, chatId, lastRefusal);
  const messages = useInfiniteQuery({ ...messagePagesQuery(chatId ?? ""), enabled: Boolean(chatId) && !refusal, retry: false });
  // Shared with the settings screens (the same queries); coding agents come and go as runners
  // report their images, so a minute's staleness is fine.
  const settings = useQuery({ ...agentSettingsQuery(workspaceId), staleTime: 60_000 });
  const agentList = useQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: 60_000, retry: false });
  const providers = useQuery({ ...modelProvidersQuery(workspaceId), staleTime: 60_000, retry: false });

  // Owners' and admins' runners (W102); members don't see runners, so their runs go to Otterflo cloud.
  const { runners, loaded: runnersLoaded } = useRunners(workspaceId, workspace.role);
  // The person's own Macs (W119): Claude Code can answer there, on their own plan.
  const { macs, servers, loaded: macsLoaded } = useMyMacs(workspaceId);
  // An agent only a runner has (Claude Code on someone's Mac or server) can answer too, on that runner.
  // A chat message the person types: Antigravity takes their Mac for it too.
  const canStart = useCallback((candidate: AgentEntry) => canStartSomewhere(candidate, [...runners, ...servers], macs, "chat"), [runners, servers, macs]);

  // The agent and model: picked here, else the chat's, else the last one used, else the default.
  const agents = useMemo(() => chatAgents(agentList.data), [agentList.data]);
  const [picked, setPicked] = useState<{ chatId: string | null; agentId: string } | null>(null);
  const [lastAgent, setLastAgent] = useStoredState<string | null>(
    personKey(`otterflo.chats.agent.${workspaceId}`),
    null,
    (value): value is string | null => value === null || isString(value),
  );
  const pickedHere = picked && picked.chatId === chatId ? picked.agentId : null;
  const agent = pickAgent(agents, [pickedHere, chat.data?.agentId, chatId ? null : lastAgent, settings.data?.defaultAgent], canStart);
  const agentName = agent ? agentDisplayName(agent) : "the agent";
  const models = useMemo(() => modelChoices(agent, providers.data, settings.data?.defaultModel), [agent, providers.data, settings.data]);
  const [modelMemory, setModelMemory] = useStoredState<Record<string, string>>(personKey(`otterflo.chats.models.${workspaceId}`), {}, isModelMemory);
  const model = (agent && models.find((choice) => choice.key === modelMemory[agent.id])) || models[0] || null;
  // How hard the built-in agent thinks (contracts/model-routing.md, "Effort"): picked here, else the
  // chat's last, the person's default, the workspace's, Medium, as the API resolves it. Only a pick
  // made here is sent; the rest the API fills in the same way. A new chat's pick is its own: it moves
  // to the chat its first message makes, and goes when the composer moves to another chat, so the
  // next new chat starts from the defaults.
  const meSettings = useQuery({ ...meSettingsQuery(), staleTime: 60_000, retry: false });
  const [pickedEffort, setPickedEffort] = useState<EffortPick | null>(null);
  const effortHere = effortPickIn(pickedEffort, chatId);
  useEffect(() => setPickedEffort(effortPickLeft), [chatId]);
  const effort = pickEffort([effortHere, chat.data?.effort, meSettings.data?.defaultEffort, settings.data?.defaultEffort]);
  const takesEffort = Boolean(agent && isBuiltInAgent(agent));
  // Where the message's run goes (W102): the place picked last, while it can take this agent and model.
  const [wantedWhere, setWantedWhere] = useStoredState<string>(personKey(`otterflo.chats.where.${workspaceId}`), "cloud", isString);
  const whereChoices = useMemo(
    () => whereOptions(runners, { agent, model: model?.model, providers: providers.data, kind: "chat" }, macs),
    [runners, agent, model, providers.data, macs],
  );
  const runPlace: Where = settleWhere(whereChoices, asWhere(wantedWhere), { loaded: runnersLoaded && macsLoaded });
  // With run locations (contracts/run-locations.md, "The run picker"), the agent's places and the
  // person's run order replace those: Automatic by default once the order holds more than Otterflo
  // cloud, and the chat keeps the last pick, as it keeps its agent.
  const [wantedPlace, setWantedPlace] = useStoredState<string | null>(
    personKey(`otterflo.chats.place.${workspaceId}`),
    null,
    (value): value is string | null => value === null || isString(value),
  );
  const placeChoices = usePlaceChoices(workspaceId, agent?.id ?? null);
  const chatPlace = placeChoices.choices ? settlePlace(placeChoices.choices, wantedPlace ?? (wantedWhere === "cloud" ? null : wantedWhere)) : null;
  const placePick: PlacePick | null =
    placeChoices.choices && chatPlace
      ? { choices: placeChoices.choices, value: chatPlace, onChange: setWantedPlace, workspaceName: workspace.name, harness: agent?.id ?? null }
      : null;
  // Menus opened from outside: "Start elsewhere" (W103) opens Where, or the model picker where there's one place.
  const [whereMenuOpen, setWhereMenuOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  // The run goes to the person's own plan (their Mac, server or cloud machine): no model, no effort, no Plan first.
  const runWhere = chatPlace ? startWhere(chatPlace) : whereInput(runPlace);
  const onMac = chatPlace ? ownPlan(chatPlace) : (runWhere?.startsWith("mac:") ?? false);
  // Where the message's run goes: the Where chip above the message box (./where-chip.tsx).
  const whereChoice: WhereChoice = { options: whereChoices, value: runPlace, onChange: (next) => setWantedWhere(next), places: placePick };

  // The chat's focus, a teamspace or a project (./focus-api.ts): the chat's own, or held for a new
  // chat until its first message makes the chat with it. The chip shows where the server knows chat
  // focus: its chats carry `focus`.
  const chatsList = useQuery({ ...chatsListQuery(workspaceId), enabled: !chatId, staleTime: 60_000 });
  const chatWithFocus = chat.data as ChatWithFocus | undefined;
  const focusHere = chatId ? chatFocusOf(chatWithFocus) !== undefined : knowsChatFocus((chatsList.data ?? []) as ChatWithFocus[]);
  const [newChatFocus, setNewChatFocus] = useState<ChatFocus | null>(null);
  useEffect(() => setNewChatFocus(null), [chatId]);
  const [savingFocus, setSavingFocus] = useState<{ chatId: string; focus: ChatFocus | null } | null>(null);
  const chatFocus: ChatFocus | null = chatId ? (savingFocus?.chatId === chatId ? savingFocus.focus : (chatFocusOf(chatWithFocus) ?? null)) : newChatFocus;
  const changeFocus = (focus: ChatFocus | null) => {
    if (!chatId) {
      setNewChatFocus(focus);
      return;
    }
    setSavingFocus({ chatId, focus });
    chatFocusApi
      .setChatFocus(chatId, focus?.id ?? null)
      .then((updated) => {
        queryClient.setQueryData(queryKeys.chat(chatId), updated);
        void queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspaceId) });
      })
      .catch((error: unknown) => toast.error("Couldn't change the chat's focus", { description: errorText(error) }))
      .finally(() => setSavingFocus((current) => (current?.chatId === chatId ? null : current)));
  };
  // Its creator picks it; everyone else in a shared chat sees it.
  const focusChoice: FocusChoice | null =
    focusHere && chat.data?.access !== "view"
      ? { value: chatFocus, onChange: changeFocus, canChange: !chatId || (chat.data?.access ?? "owner") === "owner" }
      : null;

  // The newest run: Stop, the approval keys and the queue follow it.
  const history = useMemo(() => chatHistory(messages.data), [messages.data]);
  const latest = chatRunId(history, chat.data);
  const run = useRun(latest, { follow: true });
  const running = isRunActive(run);
  // Members a chat is shared with see someone else's run but can't stop it (403): Stop is off,
  // and says who can stop it, the chat's creator among them.
  const stoppable = canStopRun(run, { viewerId: me.user.id, chatAccess: chat.data?.access, role: workspace.role });
  // Who's in the chat, who made it, renaming (./use-chat-sharing.ts).
  const chatSharing = useChatSharing({ chatId, chat: chat.data, workspaceId, viewerId: me.user.id });
  const chatMembers = chatSharing.members;
  const [people, setPeople] = useState(false);
  // A queued message taken back to edit (W31) goes back into the composer.
  const [restore, setRestore] = useState<{ key: number; text: string } | null>(null);
  // A new chat another screen started with words of its own (the Plugins activity's "Use in a chat").
  useEffect(() => {
    if (chatId) return;
    const text = takeNewChatText();
    if (text) setRestore({ key: Date.now(), text });
  }, [chatId]);
  // A message Home's or a teamspace's ask box sent (features/home): taken once, sent as soon as an agent is picked.
  // Taken in an effect, not the state's initializer: a strict-mode double call would drop it.
  const [askedSend, setAskedSend] = useState<NewChatSend | null>(null);
  useEffect(() => {
    const message = takeNewChatSend(chatId);
    if (message) setAskedSend(message);
  }, [chatId]);
  // A refused message asked about (W44) leaves the composer and waits above it until it is sent.
  const [release, setRelease] = useState<{ key: number; content: string } | null>(null);
  const asks = useChatAsks(workspaceId, chatId);
  // A decision card takes its own keys, inside it: a choice, or Merge (features/swarms/decision-card.tsx).
  const waitingOnMe = pendingApprovalFor(run, me.user.id);
  const myApproval = waitingOnMe && !isReadableDecision(waitingOnMe) ? waitingOnMe : null;
  const [denyingId, setDenyingId] = useState<string | null>(null);
  // Whether the composer holds a message, and until when it did: then the card's keys below aren't for the card.
  const writing = useRef({ now: false, until: 0 });
  const onWriting = useCallback((value: boolean) => {
    writing.current = { now: value, until: performance.now() };
  }, []);
  // Since when the same cards wait: a key pressed as one arrives, or again once one is answered, isn't an answer to the next. Nor is a click.
  const { standing, onClickCapture } = useWaitingCards(pendingApprovals(run));
  const [sharing, setSharing] = useState(false);

  useSyncExternalStore(queue.subscribe, queue.getVersion);
  const queued = queue.get(chatId);

  const sendContext: SendContext = { workspaceId, queryClient, store, me: { userId: me.user.id, name: me.user.name }, agentName, focusId: chatId ? null : (newChatFocus?.id ?? null) };
  const sendContextRef = useRef(sendContext);
  sendContextRef.current = sendContext;

  // A message queued behind a run that ended without this tab hearing it (a reload) goes out now.
  // After a 409 it waits for the run that was going: following that run makes its end send the
  // message (the runs store's `ended`), so nothing here retries, let alone in a loop.
  useEffect(() => {
    if (!chatId || !queued || queued.error) return;
    if ((queued.attempts ?? 0) === 0) {
      // A lead waiting for the agents it started takes messages too: one wakes it (features/swarms).
      if (run.ended || run.status === "waiting_helpers") void flushQueued(sendContextRef.current, chatId);
      return;
    }
    if (queued.waitFor && !store.getRun(queued.waitFor).ended) store.follow(queued.waitFor);
  }, [chatId, queued, run.ended, run.status, store]);

  // Another chat: nothing half-done carries over.
  useEffect(() => setDenyingId(null), [chatId]);

  // Messages sent while the agent works (./run-messages.ts): at the bottom until it has them. The
  // run's events say when one is taken, delivered or taken back: the chat reads its messages again.
  const waiting = useMemo(() => waitingMessages(history), [history]);
  const deliveries = useRef(run.deliveries);
  useEffect(() => {
    if (!chatId || !deliveriesChanged(deliveries.current, run.deliveries)) return;
    deliveries.current = run.deliveries;
    void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId) });
  }, [chatId, run.deliveries, queryClient]);
  // A run that ends with messages still waiting: the API sends them on as the chat's next message,
  // which starts the next run, just after the run's last event. Read the chat again then.
  const waitingAtEnd = run.ended && waiting.length > 0;
  useEffect(() => {
    if (!chatId || !waitingAtEnd) return;
    const again = () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.chat(chatId) });
    };
    again();
    const timer = setTimeout(again, 2_000);
    return () => clearTimeout(timer);
  }, [chatId, waitingAtEnd, latest, queryClient]);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const removeWaiting = async (message: Message) => {
    setRemoving((ids) => new Set(ids).add(message.id));
    try {
      await chatsApi.removeQueuedMessage(message.chatId, message.id);
      updateNewestMessages(queryClient, message.chatId, (messages) => (messages ?? []).filter((item) => item.id !== message.id));
    } catch (error) {
      // 409: the agent has it already. Either way, the chat as the server has it now.
      toast.error(isApiError(error) && error.status === 409 ? "The agent has it already" : "Couldn't take it back", { description: errorText(error) });
    } finally {
      setRemoving((ids) => {
        const next = new Set(ids);
        next.delete(message.id);
        return next;
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages(message.chatId) });
    }
  };

  const send = async ({ content, attachments, delivery }: ComposerSubmit) => {
    // Writing in a chat makes its preview tab stick (./chat-tabs.ts).
    if (chatId) onSent?.(chatId);
    if (!agent) {
      toast.error("No agent can answer here yet", { description: "An owner or admin can set one up in Settings." });
      throw new Error("No agent");
    }
    const runner = runWhere;
    // On a Mac (or the person's server or cloud machine), the agent uses their own plan and model (contracts/run-locations.md).
    const input: SendInput = {
      content,
      attachments: attachments.map((nodeId) => ({ nodeId })),
      agent: {
        id: agent.id,
        ...(model && !onMac ? { model: model.model } : {}),
        ...(runner ? { where: runner } : {}),
        ...(myFiles.on ? { myFiles: true } : {}),
        ...(effortHere && takesEffort && !onMac ? { effort: effortHere } : {}),
        ...modeInput(chatMode.mode, modeContext),
      },
    };
    await sendInput(input, delivery);
  };

  // The ask box's message goes out once the agent and its places are known; if it can't, it waits in the composer.
  useEffect(() => {
    if (!askedSend || askedSend.chatId !== chatId) return;
    if (!agentList.isFetched || !settings.isFetched || !runnersLoaded || !macsLoaded) return;
    const message = askedSend;
    setAskedSend(null);
    if (!agent) {
      setRestore({ key: Date.now(), text: message.text });
      return;
    }
    void send({ content: message.text, attachments: message.attachments }).catch(() => setRestore({ key: Date.now(), text: message.text }));
    // `send` reads the current agent, model and place.
  }, [askedSend, chatId, agentList.isFetched, settings.isFetched, runnersLoaded, macsLoaded, agent]);

  // A file pasted or dropped into a new chat's composer needs the chat to hold it (its own files,
  // contracts/product-api.md, "Pasting and dropping files into a message"): the chat is made then,
  // once, and the message goes to it. Another chat (or the message sent) starts over.
  const early = useRef<Promise<string> | null>(null);
  useEffect(() => {
    early.current = null;
  }, [chatId]);
  const chatFor = useCallback(() => {
    if (chatId) return Promise.resolve(chatId);
    early.current ??= chatsApi.createChat(workspaceId, undefined, { focusId: newChatFocus?.id ?? null }).then(
      (made) => made.id,
      (error: unknown) => {
        early.current = null;
        throw error;
      },
    );
    return early.current;
  }, [chatId, workspaceId, newChatFocus]);

  // "Use My files", remembered per chat on this device (contracts/product-api.md, "Runs and My files").
  const myFilesChats = useMyFilesChats(workspaceId);
  const [newChatMyFiles, setNewChatMyFiles] = useState(false);
  const myFiles = {
    on: chatId ? myFilesChats.has(chatId) : newChatMyFiles,
    onChange: (on: boolean) => (chatId ? myFilesChats.set(chatId, on) : setNewChatMyFiles(on)),
  };
  useEffect(() => setNewChatMyFiles(false), [chatId]);

  // The run's mode, per chat on this device (./mode.ts): Plan first is off where the run goes to the
  // person's own Mac, server or cloud machine; Ask shows where the server takes it.
  const chatMode = useChatMode(workspaceId, chatId);
  const modeContext: ModeContext = { where: chatPlace ?? whereInput(runPlace), askSupported: takesAsk(settings.data) };

  // A message the API refused, said above the composer until it sends or is dismissed (./send-refusal.tsx).
  const [refused, setRefused] = useState<{ chatId: string | null; error: unknown } | null>(null);
  const sendRefusal = refused && refused.chatId === chatId ? sendRefusalOf(refused.error) : null;

  /**
   * Sends a message's input now. While an agent works in the chat, it goes to that run
   * (./run-messages.ts): it steers, or with `follow_up` it waits for the run's current work.
   */
  const sendInput = async (input: SendInput, delivery?: DeliveryMode) => {
    const route = sendRoute(latest, Boolean(chatId) && running, delivery);
    if (chatId && route.kind === "run") {
      try {
        const sent = await chatsApi.sendRunMessage(route.runId, { ...input, delivery: route.delivery });
        setRefused(null);
        updateNewestMessages(queryClient, chatId, (messages) =>
          messages && !messages.some((item) => item.id === sent.id) ? [...messages, sent] : (messages ?? [sent]),
        );
        // The run had just ended: the message started the next one, which the chat follows.
        if (sent.runId && sent.runId !== route.runId) store.follow(sent.runId);
        void queryClient.invalidateQueries({ queryKey: queryKeys.chat(chatId) });
      } catch (error) {
        setRefused({ chatId, error });
        throw error;
      }
      return;
    }
    let target = chatId;
    try {
      if (!target && early.current) {
        // Made for its pasted files: the message names it, as a new chat's first message does.
        target = await early.current;
        await chatsApi.renameChat(target, titleFromMessage(input.content)).catch(() => undefined);
        // A focus picked after its files went in: the chat takes it before its first run.
        if (newChatFocus) await chatFocusApi.setChatFocus(target, newChatFocus.id).catch(() => undefined);
      }
      // A new chat made before its message was refused takes the message when it's sent again.
      const result = await postChatMessage(sendContext, target, input, (made) => {
        early.current = Promise.resolve(made);
      });
      setRefused(null);
      // A run started: a budget that refused one before lets runs start again.
      if (target) budgetNotes(workspaceId).clear(target);
      if (!chatId) {
        setLastAgent(input.agent.id);
        // A new chat keeps "Use My files" as it was picked for its first message.
        if (input.agent.myFiles) myFilesChats.set(result.chatId, true);
        // And its effort pick, which the next new chat doesn't inherit.
        setPickedEffort((picked) => effortPickMade(picked, result.chatId));
        // And its mode, as it went with its first message.
        const sentMode: ChatMode = input.agent.planFirst ? "plan_first" : input.agent.permissionMode === "ask" ? "ask" : "auto";
        chatMode.keep(result.chatId, sentMode);
        setChatId(result.chatId);
      }
    } catch (error) {
      if (chatId && isBusy(error)) {
        // A run started somewhere else first: this one waits for it.
        queue.add({ chatId, input });
        void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId) });
        return;
      }
      // A monthly budget refused its run: the note above the composer says so and offers to ask
      // to go over (features/spend, W44); it stays until they ask, dismiss it, or the budget allows
      // runs. The text goes back into the composer; once asked, it leaves it (`release`).
      if (chatId && noteBudgetRefusal(error, { workspaceId, input: { chat: { chatId, ...input } } })) throw error;
      // The deployment's included AI is used up: only a model provider of their own helps.
      if (toastIncludedSpent(error, () => void navigate(at.settings("models")))) throw error;
      // Anything else: why, in place above the composer, where the text waits to be sent again.
      setRefused({ chatId, error });
      throw error;
    }
  };

  // A run its runner ended (W103): Start again sends the message that started it once more, to the
  // same agent, model (Auto when it ran on Auto), effort and runner. Start elsewhere puts the
  // message back in the composer and opens the agent menu, where "Where" picks another place.
  const startedBy = (runId: string) => history.find((message) => message.role === "user" && message.runId === runId) ?? null;
  const startAgain = (runId: string) => {
    const message = startedBy(runId);
    const ran = store.getRun(runId).run;
    if (!message || !ran) {
      toast.error("Couldn't start it again", { description: "The message that started it isn't loaded. Send it again from the composer." });
      return;
    }
    // Where it ran: its place (contracts/run-locations.md), else its sandbox on an older server.
    const place = ran.location && ran.location.where !== "cloud" ? ran.location.where : whereOfSandbox(ran.sandbox);
    const where = isPlaceWhere(place) && place !== "cloud" && place !== "auto" ? place : undefined;
    void sendInput({
      content: message.content,
      attachments: message.attachments.flatMap((attachment) => ("nodeId" in attachment ? [{ nodeId: attachment.nodeId }] : [])),
      // The same way: plan first and Ask too, when it started so.
      agent: {
        id: ran.agent.id,
        ...(ownPlan(where) ? {} : restartModel(ran)),
        ...(where ? { where } : {}),
        ...planFirstInput({ on: ran.planFirst === true, blocked: planFirstBlocked(where) }),
        ...(ran.permissionMode === "ask" ? { permissionMode: "ask" as const } : {}),
      },
    }).catch(() => undefined);
  };
  const startElsewhere = (runId: string) => {
    const message = startedBy(runId);
    if (message) setRestore({ key: Date.now(), text: message.content });
    if (whereShown(whereChoice)) setWhereMenuOpen(true);
    else setPickerOpen(true);
  };

  // A lead's Stop stops the agents it started too, so it asks first, listing them (features/swarms).
  const stopAgents = useRunStopConfirm(run);
  const stop = () => {
    if (!latest) return;
    stopAgents.request(() => store.stop(latest).catch((error: unknown) => toast.error("Couldn't stop the agent", { description: errorText(error) })));
  };

  const openPath = useCallback(
    (path: string) => {
      const node = tree.loaded ? nodeAtPath(tree, path) : undefined;
      if (node) openFile(node.id);
      else toast("That file isn't in the workspace any more.");
    },
    [tree, openFile],
  );

  // ⌘↵, ⌥⌘↵ and ⌘⌫ reach the waiting card from anywhere in the chat, such as an empty composer.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The composer took it: ⌘↵ sent the message.
    if (event.defaultPrevented) return;
    // A card hidden from the person takes Deny (⌘⌫) only: `canAllow` keeps Allow off.
    if (!myApproval || run.deciding[myApproval.id]) return;
    const target = event.target as HTMLElement;
    if (!mayAnswerCard(target, event.currentTarget)) return;
    const decision = approvalKeyDecision(event.nativeEvent, {
      inApprovalCard: Boolean(target.closest?.("[data-approval-card]")),
      fieldText: isEditableTarget(target) ? ((target as HTMLInputElement | HTMLTextAreaElement).value ?? "") : null,
      platform,
      // An input the API cut short can't be allowed: the person hasn't seen all of it.
      allowable: canAllow(myApproval),
      // Nor always allowed where the card doesn't offer it: a run in Ask, a card that asks every time.
      alwaysAllow: offersAlwaysAllow(myApproval, run.run),
      writing: writing.current.now,
      waitedMs: event.nativeEvent.timeStamp - Math.max(standing.current.since, writing.current.until),
      // An email or a post goes out for good, and its edits live in its card: only the card answers it.
      ownKeysOnly: goesOut(myApproval),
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
  const title = chat.data?.title ?? (firstMessage ? titleFromMessage(firstMessage.content) : chatId ? "" : "New chat");
  // The model picker (./model-picker.tsx): every agent and model, the built-in agent's effort, favorites.
  const favorites = useModelFavorites(workspaceId);
  const pickerRowsHere = useMemo(
    () => pickerRows({ agents, providers: providers.data, defaultModel: settings.data?.defaultModel, canStart, ownPlan: onMac }),
    [agents, providers.data, settings.data?.defaultModel, canStart, onMac],
  );
  const picker: PickerChoice = {
    rows: pickerRowsHere,
    picked: pickedRowKey(agent, model, onMac),
    label: triggerLabel({ agent, model, effort: takesEffort && !onMac ? effort : null, ownPlan: onMac }),
    favorites: favorites.favorites,
    onToggleFavorite: favorites.toggle,
    // Effort is the built-in agent's; on the person's own plan the agent's CLI decides.
    effort: onMac ? null : { value: effort, onChange: (next) => setPickedEffort({ chatId, effort: next }) },
    onPick: (row) => {
      setPicked({ chatId, agentId: row.agent.id });
      if (!chatId) setLastAgent(row.agent.id);
      const pickedModel = row.model;
      if (pickedModel) setModelMemory((previous) => ({ ...previous, [row.agent.id]: pickedModel.key }));
    },
    onManage: () => void navigate(at.settings("api-keys")),
    open: pickerOpen,
    onOpenChange: setPickerOpen,
  };
  const modeChoice: ModeChoice = {
    value: chatMode.mode,
    onChange: chatMode.onChange,
    modes: offeredModes(modeContext),
    blocked: (mode) => modeBlocked(mode, modeContext),
  };

  // Who can see the chat, in the Tools menu (./tools-menu.tsx): through chat sharing (contracts/chat-sharing.md).
  const sharingNow = chatMembers.data;
  const sharedWith = [
    ...(sharingNow && sharingNow.creator.userId !== me.user.id ? [sharingNow.creator.name] : []),
    ...(sharingNow?.members ?? []).filter((member) => member.userId !== me.user.id).map((member) => member.name),
  ];
  const ownsChat = (chat.data?.access ?? "owner") === "owner";
  const access: AccessChoice | null = !chatId
    ? { state: "private", people: [], canManage: true, pending: true, onShare: () => undefined, onMakePrivate: async () => undefined }
    : sharingNow === null || !chat.data
      ? null
      : {
          state: chatSharing.shared ? "people" : "private",
          people: sharedWith,
          canManage: ownsChat,
          pending: false,
          onShare: () => (ownsChat ? setSharing(true) : setPeople(true)),
          onMakePrivate: async () => {
            for (const member of sharingNow?.members ?? []) await chatsApi.removeChatMember(chatId, member.userId);
            void queryClient.invalidateQueries({ queryKey: chatKeys.chatMembers(chatId) });
            void queryClient.invalidateQueries({ queryKey: queryKeys.chat(chatId) });
            void queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspaceId) });
          },
        };

  const wide = where === "chats";
  const readOnly = chat.data?.access === "view";

  const missing = refusal !== null;
  const content = (
    <>
      {refusal ? (
        <NoAccessHeader notFound={isApiError(refusal.error, "not_found")} tabs={where === "files" ? tabs : undefined} />
      ) : (
        <ChatHeader
          workspaceId={workspaceId}
          chatId={chatId}
          title={title}
          storedTitle={chat.data?.title ?? null}
          where={where}
          canShare={Boolean(chatId) && (chat.data?.access ?? "owner") === "owner"}
          onShare={() => setSharing(true)}
          sharedBy={chatSharing.sharedBy}
          onPeople={(chat.data?.access ?? "owner") === "owner" ? () => setSharing(true) : () => setPeople(true)}
          rename={chatSharing.rename}
          onNewChat={() => setChatId(null)}
          runActivity={`${latest ?? ""}:${running ? "on" : "off"}`}
          working={running}
          chat={chat.data ?? null}
          onDeleted={() => (onChatGone && chatId ? onChatGone(chatId) : setChatId(null))}
          tabs={where === "files" ? tabs : undefined}
        />
      )}

      {refusal && chatId ? (
        <NoAccess chatId={chatId} error={refusal.error} onNewChat={() => setChatId(null)} />
      ) : (
        <>
          <MessageScroller chatId={chatId} version={`${history.length}:${run.lastSeq}:${queued ? 1 : 0}:${asks.length}`}>
            <ChatThread className="pt-8 pb-6">
              {chatId && messages.isLoading ? <p className="text-xs text-muted-foreground">Loading the chat</p> : null}
              {messages.hasNextPage ? (
                <LoadEarlier loading={messages.isFetchingNextPage} onLoad={() => void messages.fetchNextPage()} />
              ) : chatSharing.shared && chatSharing.creator && chat.data && history.length > 0 ? (
                <StartOfHistory creatorName={chatSharing.creator.name} at={chat.data.createdAt} viewerIsCreator={chatSharing.creator.userId === me.user.id} />
              ) : null}
              {messages.isError ? (
                <p className="text-xs text-destructive">Couldn't load this chat. {errorText(messages.error)}</p>
              ) : null}
              {withNotes(chatTimeline(history), notes).map((item, index, items) => {
                // Lines in a row sit together, as one group under what they came from.
                if (item.kind === "note")
                  return (
                    <div key={item.key} className={cn(items[index - 1]?.kind === "note" && "-mt-7")}>
                      <KnowledgeNoteLine workspaceId={workspaceId} item={item.note as KnowledgeNote} />
                    </div>
                  );
                if (item.kind === "user") {
                  // A routine's own message (its instruction and what fired it), posted for its owner.
                  if (isRoutineMessage(item.message.author)) return <RoutineMessage key={item.key} message={item.message} viewerId={me.user.id} />;
                  // W28: in a shared chat each person's message shows who sent it.
                  return chatSharing.shared ? (
                    <PersonMessage key={item.key} message={item.message} onOpen={openFile} />
                  ) : (
                    <UserMessage key={item.key} message={item.message} onOpen={openFile} />
                  );
                }
                if (item.kind === "agent") {
                  return (
                    <AgentReply key={item.key}>
                      <span className="text-sm font-semibold">{item.message.author.agent?.name ?? "Agent"}</span>
                      {item.message.hidden ? (
                        <HiddenAnswer sources={item.message.sources} dataSources={item.message.dataSources} plugins={item.message.plugins} />
                      ) : (
                        <ChatMarkdown text={item.message.content} reading />
                      )}
                      <MessageAnswerActions message={item.message} />
                    </AgentReply>
                  );
                }
                return (
                  <ChatRun
                    key={item.key}
                    runId={item.runId}
                    replies={item.replies}
                    reports={item.reports}
                    fallbackAgent={agent ? { id: agent.id, name: agentName } : null}
                    workspaceId={workspaceId}
                    viewerId={me.user.id}
                    live={item.runId === latest}
                    denyingId={denyingId}
                    onDenyingChange={setDenyingId}
                    openPath={openPath}
                    onStartAgain={item.runId === latest && !readOnly ? startAgain : undefined}
                    onStartElsewhere={item.runId === latest && !readOnly ? startElsewhere : undefined}
                    sent={item.sent}
                    openFile={openFile}
                  />
                );
              })}
              {/* The branches its runs pushed to, with Open pull request (contracts/github.md, "Chats"). */}
              {chatId && history.length > 0 ? (
                <ChatBranchStrip chatId={chatId} canAct={!readOnly && ((chat.data?.access ?? "owner") === "owner" || canManageWorkspace(workspace.role))} />
              ) : null}
              {/* Sent while the agent worked, until it has them: labeled, and its sender may take one back. */}
              {waiting.map((message) => (
                <WaitingMessage
                  key={message.id}
                  message={message}
                  shared={chatSharing.shared}
                  canRemove={canRemoveWaiting(message, me.user.id, readOnly)}
                  removing={removing.has(message.id)}
                  onRemove={() => void removeWaiting(message)}
                  onOpen={openFile}
                />
              ))}
              {queued && chatSharing.shared ? (
                <QueuedPersonMessage
                  name={me.user.name}
                  content={queued.input.content}
                  error={queued.error}
                  agentName={agentName}
                  onEdit={() => {
                    queue.remove(queued.chatId);
                    setRestore({ key: Date.now(), text: queued.input.content });
                  }}
                  onCancel={() => queue.remove(queued.chatId)}
                  onRetry={() => void flushQueued(sendContext, queued.chatId)}
                />
              ) : queued ? (
                <QueuedMessage
                  content={queued.input.content}
                  error={queued.error}
                  agentName={agentName}
                  onRemove={() => queue.remove(queued.chatId)}
                  onRetry={() => void flushQueued(sendContext, queued.chatId)}
                />
              ) : null}
              {!readOnly ? <ChatAskedMessages workspaceId={workspaceId} asks={asks} onEdit={(text) => setRestore({ key: Date.now(), text })} /> : null}
            </ChatThread>
          </MessageScroller>

          <div className={cn("shrink-0 pb-5", GUTTERS)}>
            <div className="mx-auto w-full max-w-[720px]">
              {readOnly ? null : (
                <ChatBudgetNote
                  workspaceId={workspaceId}
                  chatId={chatId}
                  waiting={asks.some((ask) => ask.state === "waiting")}
                  onAsked={(content) => setRelease({ key: Date.now(), content })}
                />
              )}
              {!readOnly && sendRefusal ? (
                <SendRefusalNote key={`${chatId ?? "new"}:${sendRefusal.text}`} refusal={sendRefusal} email={me.user.email} onDismiss={() => setRefused(null)} />
              ) : null}
              {readOnly && chatId ? (
                // W32: someone the chat is shared with to view reads; asking for reply goes to its creator.
                <ViewOnlyBar chatId={chatId} creatorName={chatSharing.creator?.name ?? null} />
              ) : (
                <Composer
                  workspaceId={workspaceId}
                  draftKey={chatId ?? "new"}
                  chatFor={chatFor}
                  myFiles={myFiles}
                  mode={modeChoice}
                  focus={focusChoice}
                  access={access}
                  shared={(chat.data?.memberCount ?? 0) > 0}
                  activeFile={activeFile}
                  picker={picker}
                  where={whereChoice}
                  whereMenuOpen={whereMenuOpen}
                  onWhereMenuOpenChange={setWhereMenuOpen}
                  running={running}
                  heldForNext={running && !sendsIntoRun(run.run, me.user.id)}
                  stopping={run.stopping}
                  onStop={stop}
                  stopDisabledReason={stoppable ? null : whoCanStop(run.run?.startedBy.name, chatMembers.data?.creator.name)}
                  stopBlockedBy={stoppable ? null : stopBlock(run.run?.startedBy, chatMembers.data?.creator)}
                  restore={restore}
                  release={release}
                  onWriting={onWriting}
                  onSend={send}
                  disabled={readOnly}
                  disabledReason="You can read this chat, not reply"
                  placeholder={history.length ? "Reply, or type @ to add a file" : "Ask an agent, or type @ to add a file"}
                />
              )}
            </div>
          </div>
        </>
      )}

      {chatId && !missing ? (
        <PeopleDialog
          open={people}
          onOpenChange={setPeople}
          chatId={chatId}
          chatTitle={title || "Chat"}
          workspaceId={workspaceId}
          viewerId={me.user.id}
        />
      ) : null}
      {stopAgents.dialog}
      {chatId && !missing ? (
        <ShareDialog
          open={sharing}
          onOpenChange={setSharing}
          chatId={chatId}
          chatTitle={title || "Chat"}
          workspaceId={workspaceId}
          viewerId={me.user.id}
        />
      ) : null}
    </>
  );

  // On the Chats page the chat is the page's scope. Beside the files it has none of its own:
  // Stop (⌘.) binds to the workbench's page scope, so it works from the editor too. The column
  // still takes focus on click, so the approval keys above hear keys after a click in the chat.
  const className = "flex min-h-0 min-w-0 flex-1 flex-col bg-background outline-none";
  // A run's session opens beside the chat (session/session-split.tsx).
  // Items named in its answers open beside this chat (./item-cards).
  const split = (
    <ChatItemsChatContext value={missing ? null : chatId}>
      <SessionSplit
        chatId={missing ? null : chatId}
        latestRunId={latest}
        workspaceId={workspaceId}
        viewerId={me.user.id}
        openPath={openPath}
        layoutButton={where === "chats"}
      >
        <SharedChatContext.Provider value={chatSharing.context}>{content}</SharedChatContext.Provider>
      </SessionSplit>
    </ChatItemsChatContext>
  );
  return wide ? (
    <ShortcutScope page render={<section aria-label="Chat" />} onKeyDown={onKeyDown} onClickCapture={onClickCapture} className={className}>
      {split}
    </ShortcutScope>
  ) : (
    <section aria-label="Chat" data-pane="chat" tabIndex={-1} onKeyDown={onKeyDown} onClickCapture={onClickCapture} className={className}>
      {split}
    </section>
  );
}

/**
 * The history scrolls on its own and stays at the newest message while the person is there; if
 * they scrolled up to read, new text doesn't pull them down.
 */
function MessageScroller({ chatId, version, children }: { chatId: string | null; version: string; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  /** When the person last scrolled by hand (wheel, touch, keys, the scrollbar). */
  const touched = useRef(0);

  useLayoutEffect(() => {
    pinned.current = true;
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [chatId]);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [version]);

  useEffect(() => {
    const element = scroller.current;
    const inner = content.current;
    if (!element || !inner) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={scroller}
      // The panel keeps its own place (pinned to the newest), so the browser's scroll anchoring stays out of it.
      className={cn("min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]", GUTTERS)}
      onWheel={() => (touched.current = Date.now())}
      onTouchMove={() => (touched.current = Date.now())}
      onPointerDown={() => (touched.current = Date.now())}
      onKeyDown={() => (touched.current = Date.now())}
      onScroll={(event) => {
        // Only the person scrolling lets go of the bottom; the panel's own scrolls (as text
        // streams in, or as history loads above) never do.
        const element = event.currentTarget;
        if (element.scrollHeight - element.scrollTop - element.clientHeight < 64) pinned.current = true;
        else if (Date.now() - touched.current < 1_000) pinned.current = false;
      }}
    >
      <div ref={content}>{children}</div>
    </div>
  );
}

/** A person's message (W04): a gray bubble at the right, with the files it carried. */
function UserMessage({ message, onOpen }: { message: Message; onOpen: (nodeId: string) => void }) {
  const tree = useTreeState();
  const attachments = message.attachments as Array<{ nodeId?: string; hidden?: boolean; name?: string; chatFile?: ChatFile }>;
  return (
    <div className="flex flex-col items-end gap-1.5">
      <UserBubble>{message.content}</UserBubble>
      {attachments.length > 0 ? (
        <div className="flex max-w-full flex-wrap justify-end gap-1.5">
          {attachments.map((attachment, index) => {
            if (attachment.hidden || !attachment.nodeId) {
              return (
                <span key={index} className="flex h-[22px] items-center gap-1.5 rounded-sm border border-border px-1.5 text-xs text-muted-foreground">
                  <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
                  Hidden{attachment.name ? `: in ${attachment.name}` : ""}
                </span>
              );
            }
            // Pasted or dropped: the chat's own file, which every reader opens.
            if (attachment.chatFile) {
              return <ChatFileChip key={attachment.nodeId} chatId={message.chatId} nodeId={attachment.nodeId} file={attachment.chatFile} align="end" />;
            }
            const node = getNode(tree, attachment.nodeId);
            // Files by the names Files shows (W74).
            const name = node ? displayName(node, tree) : "File";
            return (
              <button
                key={attachment.nodeId}
                type="button"
                disabled={tree.loaded && !node}
                onClick={() => onOpen(attachment.nodeId!)}
                className="flex h-[22px] max-w-60 items-center gap-1.5 rounded-sm border border-border bg-background px-1.5 text-xs text-foreground outline-none hover:bg-accent focus-visible:border-border-focus disabled:text-muted-foreground"
              >
                <NodeIcon name={node?.name ?? name} mediaType={node?.mediaType} role={node ? fileRole(node, tree) : "file"} strokeWidth={1.75} className="size-3.5 shrink-0" />
                <span className="truncate">{tree.loaded && !node ? "Deleted file" : name}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** A message waiting for the run to end, in the person's bubble, faded. */
function QueuedMessage({
  content,
  error,
  agentName,
  onRemove,
  onRetry,
}: {
  content: string;
  error: string | undefined;
  agentName: string;
  onRemove: () => void;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col items-end gap-1.5">
      <UserBubble className="border border-dashed border-border-focus/60 bg-subtle/50 text-muted-foreground">{content}</UserBubble>
      <div className="flex items-center gap-1.5 text-xs">
        {error ? (
          <>
            <span className="text-destructive">Couldn't send: {error}</span>
            <Button size="sm" variant="ghost" onClick={onRetry}>
              Try again
            </Button>
          </>
        ) : (
          <span className="flex items-center gap-1 text-muted-foreground">
            <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            Sends when {agentName} finishes
          </span>
        )}
        <Button size="icon-sm" variant="ghost" aria-label="Don't send it" onClick={onRemove}>
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
        </Button>
      </div>
    </div>
  );
}

/** The chats of a workspace with "Use My files" on, on this device. */
function useMyFilesChats(workspaceId: string) {
  const key = personKey(`otterflo.chats.myFiles.${workspaceId}`);
  const [ids, setIds] = useState<string[]>(() => readStored(key, [], isStringArray));
  useEffect(() => setIds(readStored(key, [], isStringArray)), [key]);
  return useMemo(
    () => ({
      has: (chatId: string) => ids.includes(chatId),
      set: (chatId: string, on: boolean) =>
        setIds((previous) => {
          const next = on ? [...new Set([...previous, chatId])].slice(-200) : previous.filter((id) => id !== chatId);
          writeStored(key, next.length ? next : undefined);
          return next;
        }),
    }),
    [ids, key],
  );
}
