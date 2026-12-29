import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { agentDisplayName, type AgentEntry } from "@/lib/agents";
import { queryKeys } from "@/lib/api/queries";
import type { MessageAbout } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { pickEffort, restartModel, type Effort } from "@/lib/effort";
import { at } from "@/lib/links";
import { isStringArray, readStored, writeStored } from "@/lib/local-storage";
import { isOnline } from "@/lib/online";
import { personKey } from "@/lib/person-storage";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { placesQuery, runOrderQuery } from "@/features/run-locations/api";
import { isPlaceWhere, ownPlan, placeChoices, type PlacePick } from "@/features/run-locations/choices";
import { usePlaceChoices } from "@/features/run-locations/use-place-choices";
import { useRunners } from "@/features/runners/api";
import { useMyMacs } from "@/features/runners/macs-api";
import { canStartSomewhere, whereOfSandbox } from "@/features/runners/where";
import { agentSettingsQuery, modelProvidersQuery, workspaceAgentsQuery } from "@/features/settings/api";
import { meSettingsQuery } from "@/features/settings/me-settings";
import { noteBudgetRefusal, useChatAsks, type ChatBudgetNote } from "@/features/spend/ask";
import { budgetNotes } from "@/features/spend/budget-notes";
import { toastIncludedSpent } from "@/features/spend/included";
import type { ChatAsk } from "@/features/spend/requests";
import type { AccessChoice } from "./access-menu";
import { agentPicks, type AgentPicks, type KeptPicks } from "./agent-picks";
import { chatKeys, chatMembersQuery, chatsApi, chatsListQuery, updateNewestMessages } from "./api";
import { aboutInput, canBeAbout, type AboutHere, type BoxAbout } from "./box-about";
import type { ComposerProps, PickerChoice } from "./composer";
import { type DraftMessage, type DraftSender, draftsOf, type MadeChat, NEW_CHAT_DRAFT, ridingFiles, useDraftPart } from "./drafts";
import { useModelFavorites } from "./favorites";
import { chatFocusApi, chatFocusOf, noSuchRoute, takesChatFocus, type ChatFocus, type ChatWithFocus } from "./focus-api";
import { useFocusOptions, type FocusChoice } from "./focus-chip";
import { errorText } from "./format";
import type { Mentionable } from "./mention-list";
import { modeBlocked, modeInput, offeredModes, takesAsk, useChatMode, type ChatMode, type ModeContext } from "./mode";
import type { ModeChoice } from "./mode-chip";
import { pickedRowKey, pickerRows, triggerLabel } from "./model-list";
import { hearNewChatText } from "./new-chat-text";
import { chatAgents, pickAgent } from "./picker";
import { planFirstBlocked, planFirstInput } from "./plan-first";
import type { QueuedMessage } from "./queue";
import { sendRoute, sendsIntoRun, type DeliveryMode } from "./run-messages";
import { emptyRunState } from "./run-state";
import { flushQueued, isBusy, messageQueue, postChatMessage, type PeopleInput, type SendContext, type SendInput } from "./send";
import { sendOnce, sentAfterAll } from "./send-once";
import { sendRefusalOf, type SendRefusal } from "./send-refusal";
import { usePicks, useStoredPick } from "./stored-picks";
import { titleFromMessage } from "./timeline";
import { MAX_ATTACHMENTS, uploadedIds } from "./uploads";
import type { ChatSharing } from "./use-chat-sharing";
import type { OpenChat } from "./use-open-chat";
import { useRunsStore } from "./use-runs";
import { whereShown, type WhereChoice } from "./where-menu";
import { agentAnswers, agentNamed, othersWrite, takesUnanswered, waitsForWords } from "./who-answers";

/*
 * The message box, for a chat or for one that doesn't exist yet: who answers and how (agent, model,
 * effort, mode, place, folder, Private files), what the message is about, and sending, with its
 * refusals, its queue and its budgets. A screen with a chat gives what ./use-open-chat.ts answered;
 * without one the first message makes the chat. `composer` goes to <Composer/> as it is; a screen
 * with a field of its own calls `send`, which sends the same way.
 *
 * What is written, and what is picked for a chat that doesn't exist yet, is in the drafts
 * (./drafts.ts), so it is there again after every move. More than one box can be on screen: they
 * show the same stored picks (./stored-picks.ts), and each has a draft of its own. What the box
 * shows is what the message goes out with: both are read from the same values here.
 */

/** What the box needs of the chat it writes in. */
export type BoxChat = Pick<
  OpenChat,
  | "chatId"
  | "chat"
  | "owns"
  | "readOnly"
  | "history"
  | "latest"
  | "run"
  | "running"
  | "stop"
  | "stopDisabledReason"
  | "stopBlockedBy"
  | "queued"
  | "removeQueued"
> & { sharing: Pick<ChatSharing, "members" | "shared"> };

/** A chat that doesn't exist yet, as `useOpenChat` answers for one: nothing said, nothing running, the person's own. */
const NEW_CHAT: BoxChat = {
  chatId: null,
  chat: undefined,
  owns: true,
  readOnly: false,
  history: [],
  latest: null,
  run: emptyRunState(""),
  running: false,
  stop: () => undefined,
  stopDisabledReason: null,
  stopBlockedBy: null,
  queued: undefined,
  removeQueued: () => undefined,
  sharing: { members: undefined, shared: false },
};

const isString = (value: unknown): value is string => typeof value === "string";
const isModelMemory = (value: unknown): value is Record<string, string> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.values(value as object).every(isString);

/** A message as a screen with a field of its own hands it over. */
export interface ComposerSubmit {
  content: string;
  /** Files of the workspace or of the chat, by node id. */
  attachments: string[];
  /** While an agent works: `steer` (↵, Send) or `follow_up` (the queue control, ⌥↵). Unset otherwise. */
  delivery?: DeliveryMode;
  /** What it is about; only its kind, id and parts go out. */
  about?: MessageAbout | null;
  /** For an agent, whoever else writes in the chat, the one its words name or the chat's: a small box at a thing on a page asks it. */
  forAgent?: boolean;
  /** For a chat that doesn't exist yet: the folder it works in, a team's or a project's, instead of the one picked in the box. */
  focusId?: string;
  /** The attachments' names, for their chips should the message come back from the queue. */
  names?: Readonly<Record<string, string>>;
}

export interface ChatComposerOptions {
  /** Where the box is. It can change while the box stays on screen: words, files and picks for a new chat stay in the workspace they are for. */
  workspaceId: string;
  /** The chat the box writes in (`useOpenChat`); null for one that doesn't exist yet. */
  chat: BoxChat | null;
  /** A new chat's first message went out, and made this chat. Not called once the person has gone somewhere else. */
  onChatMade: (chatId: string) => void;
  /** A message sets out in a chat that exists, before the answer. */
  onSending?: (chatId: string) => void;
  /** A message went out, or waits for a run to end, in this chat; also in the one it made, wherever the person is by then. */
  onSent?: (chatId: string) => void;
  /** Sharing, from the plus menu; without it the menu leaves out who can see the chat. */
  onShare?: () => void;
  /**
   * The chat panel's own box, below the chat itself. It takes the words and files other parts of the
   * app leave for a chat, and goes on to the chat its first message makes. Any other box starts over
   * once its message went, so its next one makes another chat.
   */
  inPanel?: boolean;
  /** What the next message is about, at the top of the box; it stays after sending. */
  about?: AboutHere | null;
  /** A team's or a project's folder: a new chat starts in it until the person picks another. */
  focusId?: string | null;
  /** Where the words for a new chat are kept: a name for each place that has a box for one. Default: the panel's own. */
  draft?: string;
}

export interface ChatComposer {
  /** What <Composer/> takes. */
  composer: Omit<ComposerProps, "onWriting">;
  /**
   * Sends a message with what is picked, as the box does, and leaves the box's own words alone: an
   * agent half a message there names isn't the one that answers this one.
   * Settles with the chat it went to, once it went out or waits for a run to end; rejects when it
   * couldn't go, so its words can stay where they were written. Wait for it before sending the next
   * one: a second call sends a second message.
   */
  send: (message: ComposerSubmit) => Promise<{ chatId: string }>;
  /** All a message needs has loaded: the agents, the person's runners, the chat. `send` before that finds no agent, and says so. */
  ready: boolean;
  /** Sends the message that started a run once more, the same way. */
  startAgain: (runId: string) => void;
  /** Puts the message that started a run back in the field, and opens the menu with other places. */
  startElsewhere: (runId: string) => void;
  /** The agent that answers in this chat, unless a message names another; null while none can. */
  agent: { id: string; name: string } | null;
  /** Why the last message couldn't go, for <SendRefusalNote/>. */
  refusal: SendRefusal | null;
  dismissRefusal: () => void;
  /** What <ChatBudgetNote/> takes. */
  budgetNote: Pick<ComponentProps<typeof ChatBudgetNote>, "workspaceId" | "chatId" | "waiting" | "onAsked">;
  /** The person's messages here that wait for an OK to go over a budget. */
  asks: ChatAsk[];
  /** Puts words in the field, before what is typed there. */
  putBack: (text: string) => void;
  /** The message that waits for a run to end, or this one of several: back in the field. */
  editQueued: (message?: QueuedMessage) => void;
  /** Sends the next one that waits again, after it failed. */
  retryQueued: () => void;
}

export function useChatComposer({
  workspaceId,
  chat: openChat,
  onChatMade,
  onSending,
  onSent,
  onShare,
  inPanel = false,
  about: aboutHere = null,
  focusId = null,
  draft: newDraft = inPanel ? NEW_CHAT_DRAFT : "elsewhere",
}: ChatComposerOptions): ChatComposer {
  const { chatId, chat, owns, readOnly, history, latest, run, running, stop, stopDisabledReason, stopBlockedBy, queued, removeQueued, sharing } = openChat ?? NEW_CHAT;
  const { me, workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const store = useRunsStore();
  const tree = useTreeState();
  const queue = messageQueue(workspaceId);

  // What is written here, and what is picked for a chat that doesn't exist yet. Only the picks are
  // read here: the words change with every key, and only <Composer/> shows them.
  const drafts = draftsOf(workspaceId);
  const draftKey = chatId ?? newDraft;
  const picks = useDraftPart(drafts, draftKey, (draft) => draft.picks);

  // Shared with the settings screens (the same queries); coding agents come and go as runners
  // report their images, so a minute's staleness is fine.
  const settings = useQuery({ ...agentSettingsQuery(workspaceId), staleTime: 60_000 });
  const agentList = useQuery({ ...workspaceAgentsQuery(workspaceId), staleTime: 60_000, retry: false });
  const providers = useQuery({ ...modelProvidersQuery(workspaceId), staleTime: 60_000, retry: false });
  const messageFields = settings.data?.messageFields;

  // What the page around the box says. A message that waits here goes with what it said when it was
  // sent, so the box shows that until it has gone: the person may have another page there by then.
  // What this server can't be told isn't shown: "Make it shorter" would go out without what "it" is.
  const asked = useDraftPart(drafts, draftKey, (draft) => draft.asked);
  const meant = (asked ? asked.about : aboutHere?.about) ?? null;
  const about: BoxAbout | null = meant && settings.isFetched && !canBeAbout(meant, messageFields) ? null : meant;
  const startsIn = asked ? asked.focusId : focusId;
  const clearAbout = () => {
    drafts.unask(draftKey);
    if (about === (aboutHere?.about ?? null)) aboutHere?.clear();
  };

  // The chat as the list has it, until its own answer is here: who answers in it, who may write.
  const chatsList = useQuery({ ...chatsListQuery(workspaceId), enabled: !chatId, staleTime: 60_000 });
  const known = chat ?? (chatId ? chatsList.data?.find((each) => each.id === chatId) : undefined);

  // Owners' and admins' runners (W102); members don't see runners, so their runs go to Otterflo cloud.
  const { runners, loaded: runnersLoaded } = useRunners(workspaceId, workspace.role);
  // The person's own Macs (W119): Claude Code can answer there, on their own plan.
  const { macs, servers, loaded: macsLoaded } = useMyMacs(workspaceId);
  // An agent only a runner has (Claude Code on someone's Mac or server) can answer too, on that runner.
  // A chat message the person types: Antigravity takes their Mac for it too.
  const canStart = useCallback((candidate: AgentEntry) => canStartSomewhere(candidate, [...runners, ...servers], macs, "chat"), [runners, servers, macs]);

  // The agent and model: picked here, else the chat's, else the last one used, else the default. In a
  // chat other people write in, naming an agent in the message picks that one (./who-answers.ts).
  const agents = useMemo(() => chatAgents(agentList.data), [agentList.data]);
  const agentNames = useMemo(() => agents.map((entry) => ({ id: entry.id, name: agentDisplayName(entry) })), [agents]);
  const [lastAgent, setLastAgent] = useStoredPick<string | null>(
    personKey(`otterflo.chats.agent.${workspaceId}`),
    null,
    (value): value is string | null => value === null || isString(value),
  );
  const others = othersWrite(known, sharing.members, me.user.id);
  // Also while its people load: who else is there changes nothing about an agent that is named.
  const named = useDraftPart(drafts, draftKey, (draft) => (others === false ? null : agentNamed(draft.text, agentNames, sharing.members)));
  const chatAgent = pickAgent(agents, [picks.agentId, known?.agentId, chatId ? null : lastAgent, settings.data?.defaultAgent], canStart);
  const agent = (named && agents.find((entry) => entry.id === named)) || chatAgent;
  const agentName = agent ? agentDisplayName(agent) : "the agent";
  const [modelMemory, setModelMemory] = useStoredPick<Record<string, string>>(personKey(`otterflo.chats.models.${workspaceId}`), {}, isModelMemory);
  // How hard the built-in agent thinks (contracts/model-routing.md, "Effort"): picked here, else the
  // chat's last, the person's default, the workspace's, Medium, as the API resolves it. Only a pick
  // made here is sent; the rest the API fills in the same way. A new chat's pick is its own: it moves
  // to the chat its first message makes, so the next new chat starts from the defaults.
  const meSettings = useQuery({ ...meSettingsQuery(), staleTime: 60_000, retry: false });
  const effort = pickEffort([picks.effort, known?.effort, meSettings.data?.defaultEffort, settings.data?.defaultEffort]);
  // Where the message's run goes: the place picked last, among the runners and Macs (W102) or, with
  // run locations (contracts/run-locations.md, "The run picker"), among the agent's places. The chat
  // keeps the last pick, as it keeps its agent.
  const [wantedWhere, setWantedWhere] = useStoredPick<string>(personKey(`otterflo.chats.where.${workspaceId}`), "cloud", isString);
  const [wantedPlace, setWantedPlace] = useStoredPick<string | null>(
    personKey(`otterflo.chats.place.${workspaceId}`),
    null,
    (value): value is string | null => value === null || isString(value),
  );
  const places = usePlaceChoices(workspaceId, agent?.id ?? null);
  // What the agent takes of those picks is what the box shows (./agent-picks.ts).
  const defaultModel = settings.data?.defaultModel;
  const kept = useMemo<KeptPicks>(
    () => ({ providers: providers.data, defaultModel, models: modelMemory, runners, macs, loaded: runnersLoaded && macsLoaded, where: wantedWhere, place: wantedPlace }),
    [providers.data, defaultModel, modelMemory, runners, macs, runnersLoaded, macsLoaded, wantedWhere, wantedPlace],
  );
  const shown = useMemo(() => agentPicks(agent, places.choices, kept), [agent, places.choices, kept]);
  const { model, whereChoices, runPlace, chatPlace, onMac, takesEffort } = shown;
  const placePick: PlacePick | null =
    places.choices && chatPlace
      ? { choices: places.choices, value: chatPlace, onChange: setWantedPlace, workspaceName: workspace.name, harness: agent?.id ?? null }
      : null;
  // Menus opened from outside: "Start elsewhere" (W103) opens the places, or the model picker where there's one place.
  const [whereMenuOpen, setWhereMenuOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Where the message's run goes: "Runs on" in the plus menu (./where-menu.tsx).
  const whereChoice: WhereChoice = { options: whereChoices, value: runPlace, onChange: (next) => setWantedWhere(next), places: placePick };

  // The chat's folder, a team's or a project's (./focus-api.ts): the chat's own, or held for a new
  // chat until its first message makes the chat with it. One that is gone from the files is no folder:
  // runs ignore it, and a new chat couldn't be made in it.
  const chatWithFocus = known as ChatWithFocus | undefined;
  const folders = useFocusOptions(workspaceId, true);
  const allFolders = [...folders.options.teams, ...folders.options.projects];
  const folderKnown = (chatId ? chatFocusOf(chatWithFocus) !== undefined || !known : takesChatFocus(chatsList.data as ChatWithFocus[] | undefined)) && !folders.missing;
  const [savingFocus, setSavingFocus] = useState<{ chatId: string; focus: ChatFocus | null } | null>(null);
  const wantedFolder: ChatFocus | null = chatId
    ? savingFocus?.chatId === chatId
      ? savingFocus.focus
      : (chatFocusOf(chatWithFocus) ?? null)
    : picks.folder !== undefined
      ? picks.folder
      : (allFolders.find((option) => option.id === startsIn) ?? null);
  const folderNode = wantedFolder && tree.loaded ? getNode(tree, wantedFolder.id) : null;
  const folder: ChatFocus | null =
    wantedFolder && folderKnown && folderNode !== undefined
      ? // By the name it has now, whenever it was picked.
        { ...wantedFolder, name: allFolders.find((option) => option.id === wantedFolder.id)?.name ?? folderNode?.name ?? wantedFolder.name }
      : null;
  const changeFolder = (focus: ChatFocus | null) => {
    if (!chatId) {
      drafts.pick(draftKey, { folder: focus });
      return;
    }
    setSavingFocus({ chatId, focus });
    chatFocusApi
      .setChatFocus(chatId, focus?.id ?? null)
      .then((updated) => {
        queryClient.setQueryData(queryKeys.chat(chatId), updated);
        void queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspaceId) });
      })
      .catch((error: unknown) => toast.error("Couldn't change the chat's folder", { description: errorText(error) }))
      .finally(() => setSavingFocus((current) => (current?.chatId === chatId ? null : current)));
  };
  // Its creator picks it; everyone else in a shared chat sees it.
  const focusChoice: FocusChoice | null = folderKnown && !readOnly ? { value: folder, onChange: changeFolder, canChange: !chatId || (Boolean(chat) && owns) } : null;

  // A question or a plan here waits for this person's words: then they are for the agent.
  const waits = waitsForWords(run, me.user.id);

  const asks = useChatAsks(workspaceId, chatId);
  // The message a budget refused here, as its note offers to ask about it.
  const refusedInput = chatId ? budgetNotes(workspaceId).get(chatId)?.input : undefined;
  const refusedFiles = (refusedInput && "chat" in refusedInput ? (refusedInput.chat.attachments ?? []) : []).map(({ nodeId }) => nodeId);

  /** What a message to an agent is sent with: its run goes by that agent's name from the first moment. */
  const sendContext = (agentId?: string): SendContext => ({
    workspaceId,
    queryClient,
    store,
    me: { userId: me.user.id, name: me.user.name },
    agentName: agentDisplayName(agents.find(({ id }) => id === agentId) ?? { id: agentId }),
  });
  const sendContextRef = useRef(sendContext);
  sendContextRef.current = sendContext;

  // Where the box is now, for what comes back once the person has moved on: another chat, another page, another workspace.
  const here = `${workspaceId}/${draftKey}`;
  const now = useRef({ shown: true, at: here });
  now.current.at = here;
  useEffect(() => {
    now.current.shown = true;
    return () => {
      now.current.shown = false;
    };
  }, []);
  const stillHere = () => now.current.shown && now.current.at === here;

  // A message queued behind a run that ended without this tab hearing it (a reload) goes out now.
  // After a 409 it waits for the run that was going: following that run makes its end send the
  // message (the runs store's `ended`), so nothing here retries, let alone in a loop.
  useEffect(() => {
    if (!chatId || !queued || queued.error) return;
    if ((queued.attempts ?? 0) === 0) {
      // A lead waiting for the agents it started takes messages too: one wakes it (features/swarms).
      if (run.ended || run.status === "waiting_helpers") void flushQueued(sendContextRef.current(queued.input.agent.id), chatId);
      return;
    }
    if (queued.waitFor && !store.getRun(queued.waitFor).ended) store.follow(queued.waitFor);
  }, [chatId, queued, run.ended, run.status, store]);

  // "Use My files", remembered per chat on this device (contracts/product-api.md, "Runs and My files").
  const myFilesChats = useMyFilesChats(workspaceId);
  const myFiles = {
    on: chatId ? myFilesChats.has(chatId) : picks.myFiles === true,
    onChange: (on: boolean) => (chatId ? myFilesChats.set(chatId, on) : drafts.pick(draftKey, { myFiles: on })),
  };

  // The run's mode, per chat on this device (./mode.ts): Plan first is off where the run goes to the
  // person's own Mac, server or cloud machine; Ask shows where the server takes it.
  const chatMode = useChatMode(workspaceId, chatId, { mode: picks.mode ?? "auto", onChange: (mode) => drafts.pick(draftKey, { mode }) });
  const modeContext: ModeContext = { where: shown.runWhere, askSupported: takesAsk(settings.data) };

  // Coming to a chat, and leaving one that doesn't exist yet (./drafts.ts). A chat made for a new
  // chat's files, opened before its message went, takes along what was picked for it too.
  const keepPicks = useRef({ mode: chatMode.keep, myFiles: myFilesChats.set });
  keepPicks.current = { mode: chatMode.keep, myFiles: myFilesChats.set };
  useEffect(() => {
    if (!chatId) return () => drafts.leave(newDraft);
    const came = drafts.arrive(chatId);
    if (came?.mode) keepPicks.current.mode(chatId, came.mode);
    if (came?.myFiles) keepPicks.current.myFiles(chatId, true);
    return undefined;
  }, [chatId, newDraft, drafts]);

  // The page was loaded again while a message was on its way: when it did go out, the box lets go of it.
  // One that made its chat is in that one, and so is what was written behind it.
  useEffect(() => {
    const made = chatId ?? drafts.get(draftKey).made?.id;
    if (!made) return;
    void sentAfterAll({ api: chatsApi, queryClient, me: { userId: me.user.id }, chatId: made }).then((went) => {
      if (!went) return;
      drafts.release(draftKey, went.words, went.sent.attachments.flatMap((file) => ("nodeId" in file ? [file.nodeId] : [])));
      if (!chatId) drafts.madeChat(draftKey, made, { went: {}, answers: {}, goesOn: false });
    });
  }, [chatId, draftKey, queryClient, me.user.id, drafts]);

  // A message the API refused, said above the composer until it sends or is dismissed (./send-refusal.tsx).
  const [refused, setRefused] = useState<{ at: string; error: unknown } | null>(null);
  const sendRefusal = refused?.at === here ? sendRefusalOf(refused.error) : null;

  // A file pasted or dropped into a new chat's box needs the chat to hold it (its own files,
  // contracts/product-api.md, "Pasting and dropping files into a message"): the chat is made then,
  // once, and the message goes to it.
  const folderId = folder?.id ?? null;
  const chatFor = useCallback(
    () =>
      chatId
        ? Promise.resolve(chatId)
        : drafts.chatFor(draftKey, () => chatsApi.createChat(workspaceId, undefined, { focusId: folderId }).then(({ id }) => ({ id, folderId }))).then(({ id }) => id),
    [chatId, drafts, draftKey, workspaceId, folderId],
  );
  // This visit to a chat that doesn't exist yet: the chat the panel's message made, where a second one
  // goes on, and the message on its way, which the second one waits for.
  const visit = useRef<{ made: MadeChat | null; last: Promise<unknown> }>({ made: null, last: Promise.resolve() });
  useEffect(() => {
    visit.current = { made: null, last: Promise.resolve() };
  }, [workspaceId, chatId]);

  /**
   * The chat a new chat's message goes to when there is one already: made for its files, or by its
   * message before. Named for the message, in the folder it is to work in. Null when one has to be made.
   */
  const chatMadeFor = async (made: MadeChat | null, content: string, inFolder: string | null): Promise<string | null> => {
    if (!made) return null;
    const gone = await chatsApi.renameChat(made.id, titleFromMessage(content)).then(() => false, noSuchRoute);
    if (gone) {
      // Deleted from the chats meanwhile, and the files in it with it.
      const held = (drafts.get(draftKey).sending?.uploads.length ?? 0) > 0;
      drafts.forgetMade(draftKey, "The chat that held this file was deleted. Add it again.");
      if (held) throw new Error("The chat that held its files was deleted. Add them again.");
      return null;
    }
    // A folder picked after its files went in: the chat takes it before its first run, or the message waits.
    if (made.folderId !== inFolder) {
      await chatFocusApi.setChatFocus(made.id, inFolder);
      drafts.keepMade(draftKey, { id: made.id, folderId: inFolder });
    }
    return made.id;
  };

  /**
   * Sends a message's input now; answers the chat it made, when it made one. While an agent works in
   * the chat, it goes to that run (./run-messages.ts): it steers, or with `follow_up` it waits for the
   * run's current work. One for the people in the chat goes to the chat, whatever works there.
   */
  const sendInput = async (
    input: SendInput | PeopleInput,
    { delivery, names, focusId: inFolder = folderId }: Pick<ComposerSubmit, "delivery" | "names"> & { focusId?: string | null } = {},
    from = visit.current,
  ): Promise<string | null> => {
    const route = input.agent ? sendRoute(latest, Boolean(chatId) && running, delivery) : ({ kind: "chat" } as const);
    if (chatId && route.kind === "run") {
      try {
        const sent = await sendOnce({ api: chatsApi, queryClient, me: { userId: me.user.id }, chatId }, input.content, () => chatsApi.sendRunMessage(route.runId, { ...input, delivery: route.delivery }));
        setRefused(null);
        updateNewestMessages(queryClient, chatId, (messages) =>
          messages && !messages.some((item) => item.id === sent.id) ? [...messages, sent] : (messages ?? [sent]),
        );
        // The run had just ended: the message started the next one, which the chat follows.
        if (sent.runId && sent.runId !== route.runId) store.follow(sent.runId);
        void queryClient.invalidateQueries({ queryKey: queryKeys.chat(chatId) });
      } catch (error) {
        setRefused({ at: here, error });
        throw error;
      }
      return null;
    }
    try {
      const target = chatId ?? (await chatMadeFor(from.made ?? (await drafts.madeFor(draftKey)), input.content, inFolder));
      // A new chat made before its message was refused takes the message when it's sent again.
      const result = await postChatMessage({ ...sendContext(input.agent?.id), focusId: chatId ? null : inFolder }, target, input, (made) => drafts.keepMade(draftKey, { id: made, folderId: inFolder }));
      setRefused(null);
      // A run started: a budget that refused one before lets runs start again.
      if (target) budgetNotes(workspaceId).clear(target);
      if (chatId || !input.agent) return null;
      // A new chat keeps "Use My files" as it was picked for its first message.
      if (input.agent.myFiles) myFilesChats.set(result.chatId, true);
      // And its mode, as it went with its first message.
      const sentMode: ChatMode = input.agent.planFirst ? "plan_first" : input.agent.permissionMode === "ask" ? "ask" : "auto";
      chatMode.keep(result.chatId, sentMode);
      if (inPanel) from.made = { id: result.chatId, folderId: inFolder };
      return result.chatId;
    } catch (error) {
      // Why the one before was refused is no longer what counts, whatever comes of this one.
      setRefused(null);
      if (chatId && input.agent && isBusy(error)) {
        // A run started somewhere else first: this one waits for it.
        queue.add({ chatId, input, ...(names && Object.keys(names).length ? { names } : {}) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId) });
        return null;
      }
      // A monthly budget refused its run: the note above the composer says so and offers to ask
      // to go over (features/spend, W44); it stays until they ask, dismiss it, or the budget allows
      // runs. The text goes back into the composer; once asked, it leaves it (`release`).
      if (chatId && input.agent && noteBudgetRefusal(error, { workspaceId, input: { chat: { chatId, ...input } } })) throw error;
      // The deployment's included AI is used up: only a model provider of their own helps.
      if (toastIncludedSpent(error, () => void navigate(at.settings("models")))) throw error;
      // Anything else: why, in place above the composer, where the text waits to be sent again.
      setRefused({ at: here, error });
      throw error;
    }
  };

  /**
   * Who a message is for, by its own words (./who-answers.ts): the agent it names, else the chat's; or
   * the people in the chat alone, when others write here and nothing says an agent should answer.
   */
  const forWhom = async ({ content, about, forAgent }: ComposerSubmit): Promise<{ agent: AgentEntry | null; peopleAlone: boolean }> => {
    // Its people are still loading: who gets the message depends on them. When they can't load, the agent answers, as ever.
    const members = chatId && others === null ? await queryClient.fetchQuery(chatMembersQuery(chatId)).catch(() => null) : sharing.members;
    const among = others ?? othersWrite(known, members, me.user.id);
    const named = others === false ? null : agentNamed(content, agentNames, members);
    return {
      agent: agents.find(({ id }) => id === named) ?? chatAgent,
      peopleAlone: !forAgent && takesUnanswered(messageFields) && !agentAnswers({ others: among === true, named: named !== null, about: about?.kind ?? null, waits }),
    };
  };

  /** What goes with a message to an agent. The box has it for the one it shows; words from elsewhere on the page can be for another one. */
  const picksFor = async (answers: AgentEntry): Promise<AgentPicks> => {
    if (answers === agent) return shown;
    const [listed, order] = await Promise.all([
      queryClient.fetchQuery({ ...placesQuery(workspaceId, answers.id), retry: false }),
      queryClient.fetchQuery({ ...runOrderQuery(workspaceId), retry: false, staleTime: 15_000 }),
    ]).catch(() => []);
    return agentPicks(answers, placeChoices(listed, order), kept);
  };

  /** Sends a message with what is picked; answers the chat it made. */
  const postNow = async (message: ComposerSubmit, from: typeof visit.current): Promise<string | null> => {
    const { content, attachments, delivery, names, focusId: inFolder } = message;
    if (readOnly) throw new Error("You can read this chat, not reply");
    // Writing in a chat makes it the person's last one (./beside/moves.ts, `wroteIn`).
    if (chatId) onSending?.(chatId);
    const { about, attach } = aboutInput(message.about, messageFields);
    const files = [...new Set([...(attach ? [attach] : []), ...attachments])].filter((nodeId) => nodeId !== about?.id).slice(0, MAX_ATTACHMENTS);
    const said = { content, attachments: files.map((nodeId) => ({ nodeId })), ...(about ? { about } : {}) };
    const { agent: answers, peopleAlone } = await forWhom(message);
    if (chatId && peopleAlone) {
      await sendInput({ ...said, answer: false });
      onSent?.(chatId);
      return null;
    }
    if (!answers) {
      toast.error("No agent can answer here yet", { description: "An owner or admin can set one up in Settings." });
      throw new Error("No agent");
    }
    const its = await picksFor(answers);
    // On a Mac (or the person's server or cloud machine), the agent uses their own plan and model (contracts/run-locations.md).
    const input: SendInput = {
      ...said,
      agent: {
        id: answers.id,
        ...(its.model && !its.onMac ? { model: its.model.model } : {}),
        ...(its.runWhere ? { where: its.runWhere } : {}),
        ...(myFiles.on ? { myFiles: true } : {}),
        ...(picks.effort && its.takesEffort ? { effort: picks.effort } : {}),
        ...modeInput(chatMode.mode, { ...modeContext, where: its.runWhere }),
      },
    };
    const made = await sendInput(input, { delivery, names, ...(inFolder ? { focusId: inFolder } : {}) }, from);
    if (made) {
      // The next new chat goes to the same agent, unless another one was picked while this message was on its way.
      let nextAgent = answers.id;
      setLastAgent((now) => (now !== null && now !== lastAgent ? (nextAgent = now) : answers.id));
      // What was written since goes on in the chat, which has the agent and effort of this message until it says so itself.
      const there = { agentId: inPanel ? nextAgent : answers.id, ...(picks.effort ? { effort: picks.effort } : {}) };
      const since = drafts.madeChat(draftKey, made, { went: picks, answers: there, goesOn: inPanel });
      if (since.mode) chatMode.keep(made, since.mode);
      if (since.myFiles !== undefined) myFilesChats.set(made, since.myFiles);
      if (since.folder !== undefined) void chatFocusApi.setChatFocus(made, since.folder?.id ?? null).then((chat) => queryClient.setQueryData(queryKeys.chat(made), chat), () => undefined);
      // The person may have gone somewhere else meanwhile: the chat is in their list, and nothing pulls them back.
      if (stillHere()) onChatMade(made);
    }
    onSent?.((chatId ?? made)!);
    return made;
  };
  const post = (message: ComposerSubmit): Promise<string | null> => {
    if (chatId) return postNow(message, visit.current);
    // While there is no chat yet, one at a time: the panel's second message goes into the chat the first one makes.
    const from = visit.current;
    const going = from.last.catch(() => undefined).then(() => postNow(message, from));
    from.last = going;
    return going;
  };
  const send = async (message: ComposerSubmit) => {
    const made = await post(message);
    // One in a chat that doesn't exist yet always makes it, or finds it made.
    return { chatId: chatId ?? made! };
  };

  /** Sends what is written in the box; its words are back in it when they couldn't go. */
  const submit = async (delivery?: DeliveryMode) => {
    const message = drafts.take(draftKey, { held: !chatId });
    if (!message) return;
    try {
      const made = await post({
        content: message.text.trim(),
        attachments: [...ridingFiles(message, about?.id).map(({ id }) => id), ...uploadedIds(message.uploads)],
        about,
        names: namesOf(message),
        ...(running ? { delivery: delivery ?? "steer" } : {}),
      });
      if (!made) drafts.sent(draftKey);
    } catch (error) {
      drafts.giveBack(draftKey);
      if (!stillHere()) {
        const why = errorText(error);
        toast.error(chatId ? `Your message in “${known?.title ?? "a chat"}” didn't go out` : "Your message didn't go out", {
          description: `${/[.!?…]$/.test(why) ? why : `${why}.`} Its words are still there.`,
        });
      }
    }
  };

  // The agents, the person's places and the chat have answered, so what the box shows is what a message goes out with.
  const ready =
    agentList.isFetched &&
    settings.isFetched &&
    runnersLoaded &&
    macsLoaded &&
    places.settled &&
    (!chatId || known !== undefined) &&
    (chatId !== null || !startsIn || picks.folder !== undefined || !folders.loading);

  // What sends this draft: the box as it was last drawn with it. A message that waits (for its files,
  // for the connection) goes out with what the box showed, also once the person has gone somewhere
  // else: to another chat, or with Home's box to another workspace.
  const drawn = useRef({ at: here, key: draftKey, ready, submit });
  if (drawn.current.at === here) Object.assign(drawn.current, { ready, submit });
  else drawn.current = { at: here, key: draftKey, ready, submit };
  const as = drawn.current;
  const sender = useMemo<DraftSender>(() => ({ free: () => as.ready && isOnline(), send: (delivery) => void as.submit(delivery) }), [as]);
  useEffect(() => {
    drafts.sendWith(as.key, sender);
    return () => {
      if (!as.ready) drafts.unask(as.key);
    };
  }, [drafts, as, sender]);
  useEffect(() => {
    if (ready) drafts.retry();
  }, [ready, drafts]);

  // Words another screen leaves for a new chat ("Use in a chat" on a plugin's page), after what is typed here.
  useEffect(() => hearNewChatText({ chatId, inPanel }, (text) => drafts.put(draftKey, { text }, "last")), [chatId, inPanel, drafts, draftKey]);

  // A run its runner ended (W103): Start again sends the message that started it once more, to the
  // same agent, model (Auto when it ran on Auto), effort and runner. Start elsewhere puts the
  // message back in the composer and opens the menu with other places to pick.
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
    // About the same thing and the same part of it. The server attaches its file by itself, as it did then.
    const was = message.about?.hidden ? null : message.about;
    const { about } = aboutInput(was, messageFields);
    void sendInput({
      content: message.content,
      attachments: message.attachments.flatMap((attachment) => ("nodeId" in attachment && !(about && attachment.nodeId === was?.nodeId) ? [{ nodeId: attachment.nodeId }] : [])),
      ...(about ? { about } : {}),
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
    if (message) drafts.put(draftKey, { text: message.content, files: message.attachments.flatMap((file) => ("nodeId" in file ? [{ id: file.nodeId, name: file.chatFile?.name ?? file.myFile?.name }] : [])) }, "first");
    // The menu that opens has the focus. The field gets it back when it closes.
    drafts.cueTaken(draftKey);
    if (whereShown(whereChoice)) setWhereMenuOpen(true);
    else setPickerOpen(true);
  };

  // The model picker (./model-picker.tsx): every agent and model, the built-in agent's effort, favorites.
  const favorites = useModelFavorites(workspaceId);
  const pickerRowsHere = useMemo(
    () => pickerRows({ agents, providers: providers.data, defaultModel: settings.data?.defaultModel, canStart, ownPlan: onMac }),
    [agents, providers.data, settings.data?.defaultModel, canStart, onMac],
  );
  const effortChoice = { value: effort, onChange: (next: Effort) => drafts.pick(draftKey, { effort: next }) };
  const picker: PickerChoice = {
    rows: pickerRowsHere,
    picked: pickedRowKey(agent, model, onMac),
    label: triggerLabel({ agent, model, effort: takesEffort ? effort : null, ownPlan: onMac }),
    favorites: favorites.favorites,
    onToggleFavorite: favorites.toggle,
    // Effort is the built-in agent's; on the person's own plan the agent's CLI decides.
    effort: onMac ? null : effortChoice,
    onPick: (row) => {
      if (chatId) drafts.pick(draftKey, { agentId: row.agent.id });
      else setLastAgent(row.agent.id);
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

  // Who can see the chat, in the plus menu (./access-menu.tsx): through chat sharing (contracts/chat-sharing.md).
  const sharingNow = sharing.members;
  const sharedWith = [
    ...(sharingNow && sharingNow.creator.userId !== me.user.id ? [sharingNow.creator.name] : []),
    ...(sharingNow?.members ?? []).filter((member) => member.userId !== me.user.id).map((member) => member.name),
  ];
  const access: AccessChoice | null = !chatId
    ? { state: "private", people: [], canManage: true, pending: true, onShare: () => undefined, onMakePrivate: async () => undefined }
    : sharingNow === null || !chat || !onShare
      ? null
      : {
          state: sharing.shared ? "people" : "private",
          people: sharedWith,
          canManage: owns,
          pending: false,
          onShare,
          onMakePrivate: async () => {
            for (const member of sharingNow?.members ?? []) await chatsApi.removeChatMember(chatId, member.userId);
            void queryClient.invalidateQueries({ queryKey: chatKeys.chatMembers(chatId) });
            void queryClient.invalidateQueries({ queryKey: queryKeys.chat(chatId) });
            void queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspaceId) });
          },
        };

  // Who can be named with @, where other people write too: they and the agents that can start, before the files.
  const mentionable = useMemo<Mentionable[]>(() => {
    if (!others) return [];
    const people = sharingNow ? [sharingNow.creator, ...sharingNow.members] : [];
    const seen = new Set([me.user.id]);
    return [
      ...people.filter(({ userId }) => !seen.has(userId) && seen.add(userId)).map(({ userId, name, image }) => ({ kind: "person" as const, id: userId, name, image })),
      ...agents.filter(canStart).map((entry) => ({ kind: "agent" as const, id: entry.id, name: agentDisplayName(entry), agent: entry })),
    ];
  }, [others, sharingNow, agents, canStart, me.user.id]);

  // Whether only the people in the chat get the next message.
  const forPeople = others === true && takesUnanswered(messageFields) && !agentAnswers({ others, named: named !== null, about: about?.kind ?? null, waits });
  const chatAgentName = chatAgent ? agentDisplayName(chatAgent) : "Otterflo";
  const placeholder =
    about?.placeholder ??
    (others && takesUnanswered(messageFields)
      ? waits || about?.kind === "approval"
        ? `Reply to ${chatAgentName}`
        : `Write to everyone here, or @${chatAgentName} to ask`
      : chatId
        ? "Ask for a change"
        : "What do you want to get done?");

  return {
    composer: {
      workspaceId,
      draftKey,
      inPanel,
      chatFor,
      about: { about, clear: clearAbout },
      myFiles,
      mode: modeChoice,
      focus: focusChoice,
      access,
      shared: (known?.memberCount ?? 0) > 0,
      picker,
      effort: takesEffort ? effortChoice : null,
      where: whereChoice,
      whereMenuOpen,
      onWhereMenuOpenChange: setWhereMenuOpen,
      running,
      atWork: running && run.run ? agentDisplayName(run.run.agent) : null,
      heldForNext: running && !sendsIntoRun(run.run, me.user.id),
      stopping: run.stopping,
      onStop: stop,
      stopDisabledReason,
      stopBlockedBy,
      onSend: (delivery) => {
        drafts.sendWith(draftKey, sender);
        drafts.ask(draftKey, delivery, { about, focusId: startsIn });
      },
      audience: others ? { people: forPeople, agent: agentName } : null,
      mentionable,
      placeholder,
    },
    send,
    ready,
    startAgain,
    startElsewhere,
    agent: chatAgent ? { id: chatAgent.id, name: agentDisplayName(chatAgent) } : null,
    refusal: sendRefusal,
    dismissRefusal: () => {
      setRefused(null);
      // The button that had the keyboard goes with the note.
      drafts.focus(draftKey);
    },
    budgetNote: {
      workspaceId,
      chatId,
      waiting: asks.some((ask) => ask.state === "waiting"),
      onAsked: (content) => drafts.release(draftKey, content, refusedFiles),
    },
    asks,
    putBack: (text) => drafts.put(draftKey, { text }, "first"),
    editQueued: (message = queued) => {
      if (!message) return;
      removeQueued(message);
      const { content, attachments = [], about: was } = message.input;
      // The box is about the page that is there now: the file it was about comes back among its files.
      const files = [...(was?.kind === "node" ? [was.id] : []), ...attachments.map(({ nodeId }) => nodeId)];
      drafts.put(draftKey, { text: content, files: files.map((id) => ({ id, name: message.names?.[id] })) }, "first");
    },
    retryQueued: () => {
      if (queued) void flushQueued(sendContext(queued.input.agent.id), queued.chatId);
    },
  };
}

/** The names of a message's files, by node id, as far as they are known here. */
function namesOf(message: DraftMessage): Record<string, string> {
  const names: Record<string, string> = {};
  for (const { id, name } of message.files) if (name) names[id] = name;
  for (const { nodeId, name } of message.uploads) if (nodeId) names[nodeId] = name;
  return names;
}

/** The chats of a workspace with "Use My files" on, on this device. */
function useMyFilesChats(workspaceId: string) {
  const key = personKey(`otterflo.chats.myFiles.${workspaceId}`);
  const [ids, change] = usePicks<string[]>(key, {
    read: () => readStored(key, [], isStringArray),
    write: (next) => writeStored(key, next.length ? next : undefined),
  });
  return useMemo(
    () => ({
      has: (chatId: string) => ids.includes(chatId),
      set: (chatId: string, on: boolean) =>
        change((previous) => (on ? [...new Set([...previous, chatId])].slice(-200) : previous.filter((id) => id !== chatId))),
    }),
    [ids, change],
  );
}
