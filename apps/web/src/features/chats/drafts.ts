import { useSyncExternalStore } from "react";
import { type Effort, isEffort } from "@/lib/effort";
import { isOnline, onConnectionChange } from "@/lib/online";
import { personKey } from "@/lib/person-storage";
import type { BoxAbout } from "./box-about";
import type { ChatFocus } from "./focus-api";
import { type ChatMode, isChatMode } from "./mode";
import type { DeliveryMode } from "./run-messages";
import { type ChatUpload, MAX_ATTACHMENTS, type UploadAction, uploadsPending, uploadsReducer } from "./uploads";

/*
 * What a person wrote in a message box and hasn't sent: its words, the files picked and uploaded for
 * it, and what was picked for it. There is one draft for each chat, one for the chat panel's next new
 * chat, and one for each other place that starts chats (Home, a team folder's page).
 *
 * Drafts live outside the boxes, so changing chats, opening a file or closing a box loses nothing;
 * and in this tab's session, so a reload doesn't either. A message on its way stays with its draft
 * until the API has it: if it can't go, it is back where it was written, before what was typed since.
 * One that was sent and can't set out yet (a file of it is still uploading, there is no connection)
 * waits in its draft and goes by itself, wherever the person is by then.
 */

/** The chat panel's next new chat. Home's box and a team folder's have keys of their own (features/home/home-box.tsx). */
export const NEW_CHAT_DRAFT = "new";

export interface PickedFile {
  id: string;
  /** Its name when it was picked, for as long as the file tree is loading. */
  name?: string;
}

/** What goes out: words, files of the workspace, and files from outside that ride along. */
export interface DraftMessage {
  text: string;
  files: readonly PickedFile[];
  uploads: readonly ChatUpload[];
}

/** What was picked for a message that isn't sent yet. Unset: nobody picked, so the defaults stand. */
export interface DraftPicks {
  agentId?: string;
  effort?: Effort;
  /** These three only while the chat doesn't exist: one that does keeps its own. */
  mode?: ChatMode;
  myFiles?: boolean;
  /** `null` is a pick too: all folders, wherever the box stands. */
  folder?: ChatFocus | null;
}

/** A message the person sent that waits, with what the page around the box said then: it goes with that, whichever page is there by the time it goes. */
export interface Asked {
  delivery?: DeliveryMode;
  /** What it is about. Unset: nothing. */
  about?: BoxAbout;
  /** The folder a new chat starts in, as the page said. Unset: all of them. */
  focusId?: string;
}

/** A chat made to hold a new chat's files before its first message went, and the folder it was made in. */
export interface MadeChat {
  id: string;
  folderId: string | null;
}

export interface Draft extends DraftMessage {
  picks: DraftPicks;
  made: MadeChat | null;
  /** The message on its way. `held`: its words stay in the field meanwhile (a new chat's first message). */
  sending: (DraftMessage & { held: boolean }) | null;
  /** The person sent it and something holds it: its files, the message before it, the connection. It goes by itself. */
  asked: Asked | null;
  /** Another part of the app put words or files here since the field last took the focus. */
  cue: boolean;
  /** The words are the page's, as it suggested them: nobody wrote them, so they aren't kept. */
  suggested: boolean;
}

const EMPTY: Draft = Object.freeze({ text: "", files: [], uploads: [], picks: {}, made: null, sending: null, asked: null, cue: false, suggested: false });

/** What sends a draft's messages: the box that writes in it. It stays when the box leaves the screen, so one that waits still goes. */
export interface DraftSender {
  /** Whether a message can set out now, as far as the box knows: all it needs has loaded, and there is a connection. */
  free: () => boolean;
  send: (delivery?: DeliveryMode) => void;
}

/** Nothing written and no file: only picks, which a new chat nobody wrote in doesn't keep. A suggestion left as it is isn't written. */
export const isBlank = (message: DraftMessage & { suggested?: boolean }) =>
  (message.suggested === true || message.text.trim() === "") && message.files.length === 0 && message.uploads.length === 0;

/**
 * There is a message in the box, or one on its way from it, or one being said (`dictating`): a key
 * pressed in the chat is for that then, never for a card that waits there (./keys.ts).
 */
export const holdsMessage = ({ text, files, uploads, sending }: Pick<Draft, "text" | "files" | "uploads" | "sending">, dictating: boolean): boolean =>
  text !== "" || files.length > 0 || uploads.length > 0 || sending !== null || dictating;

/** What was picked since a message set out with `went`. */
export const picksSince = (now: DraftPicks, went: DraftPicks): DraftPicks =>
  Object.fromEntries((Object.keys(now) as (keyof DraftPicks)[]).filter((pick) => now[pick] !== went[pick]).map((pick) => [pick, now[pick]]));

/** How many more files a message with these takes. The thing it is about (`aboutId`) goes as one of them. */
export const roomIn = ({ files, uploads }: Pick<DraftMessage, "files" | "uploads">, aboutId: string | null): number =>
  Math.max(0, MAX_ATTACHMENTS - files.length - uploads.length - (aboutId ? 1 : 0));

/**
 * The picked files that ride along: as many as a message takes beside its uploads and the thing it is
 * about, which isn't among them (`aboutId`). The box shows these, and these go out.
 */
export const ridingFiles = ({ files, uploads }: Pick<DraftMessage, "files" | "uploads">, aboutId?: string | null): PickedFile[] =>
  files.filter(({ id }) => id !== aboutId).slice(0, roomIn({ files: [], uploads }, aboutId ?? null));

/** Two pieces of writing in one field, each its own paragraph. */
export function joinWords(first: string, second: string): string {
  if (!first.trim()) return second;
  if (!second.trim()) return first;
  return `${first.trimEnd()}\n\n${second.trimStart()}`;
}

const joinFiles = (first: readonly PickedFile[], second: readonly PickedFile[]): PickedFile[] => {
  const seen = new Set<string>();
  return [...first, ...second].filter(({ id }) => !seen.has(id) && seen.add(id));
};

const joinUploads = (first: readonly ChatUpload[], second: readonly ChatUpload[]): ChatUpload[] => {
  const seen = new Set(first.map(({ key }) => key));
  return [...first, ...second.filter(({ key }) => !seen.has(key))];
};

const joinMessages = (first: DraftMessage, second: DraftMessage): DraftMessage => ({
  text: joinWords(first.text, second.text),
  files: joinFiles(first.files, second.files),
  uploads: joinUploads(first.uploads, second.uploads),
});

/** The words left when a message's own are taken out of a field that others were put in too (`joinWords`). */
function wordsWithout(text: string, went: string): string {
  if (text === went) return "";
  const said = went.trim();
  if (text.trimStart().startsWith(`${said}\n\n`)) return text.trimStart().slice(said.length).trimStart();
  if (text.trimEnd().endsWith(`\n\n${said}`)) return text.trimEnd().slice(0, -said.length).trimEnd();
  return text;
}

/** What a draft holds besides the message on its way. One that left the field at once left nothing in it. */
function besides(draft: Draft): DraftMessage {
  const went = draft.sending;
  if (!went?.held) return { text: draft.text, files: draft.files, uploads: draft.uploads };
  return {
    text: wordsWithout(draft.text, went.text),
    files: draft.files.filter(({ id }) => !went.files.some((file) => file.id === id)),
    uploads: draft.uploads.filter(({ key }) => !went.uploads.some((upload) => upload.key === key)),
  };
}

/** Whether it is still the message the person sent: the same words and files, none of which failed since. */
function sameMessage(before: DraftMessage, now: DraftMessage): boolean {
  const failed = ({ uploads }: DraftMessage) => uploads.filter(({ status }) => status === "failed").length;
  const same = <T>(some: readonly T[], others: readonly T[], id: (each: T) => string) => some === others || (some.length === others.length && some.every((each, at) => id(each) === id(others[at]!)));
  return before.text === now.text && same(before.files, now.files, ({ id }) => id) && same(before.uploads, now.uploads, ({ key }) => key) && failed(before) === failed(now);
}

/** A draft as this tab's session keeps it. */
export type StoredDraft = Partial<Pick<Draft, "text" | "files" | "uploads" | "picks" | "made">>;

/** What is stored of a draft; null when there is nothing worth keeping. */
export function toStored(draft: Draft): StoredDraft | null {
  // One on its way counts as unsent until the API has it: a reload in between must not lose it.
  const message = draft.sending ? joinMessages(draft.sending, besides(draft)) : { ...draft, text: draft.suggested ? "" : draft.text };
  // An upload that hasn't finished can't go on after a reload, and a thumbnail lives as long as its page.
  const uploads = message.uploads.filter((upload) => upload.status === "done").map((upload) => ({ ...upload, preview: null }));
  if (isBlank({ ...message, uploads })) return null;
  return {
    ...(message.text ? { text: message.text } : {}),
    ...(message.files.length ? { files: message.files } : {}),
    ...(uploads.length ? { uploads } : {}),
    ...(Object.keys(draft.picks).length ? { picks: draft.picks } : {}),
    ...(draft.made ? { made: draft.made } : {}),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const listOf = <T>(value: unknown, isItem: (item: Record<string, unknown>) => boolean): T[] =>
  Array.isArray(value) ? (value.filter((item) => isRecord(item) && isItem(item)) as T[]) : [];

function storedPicks(value: unknown): DraftPicks {
  if (!isRecord(value)) return {};
  const { agentId, effort, mode, myFiles, folder } = value;
  return {
    ...(typeof agentId === "string" ? { agentId } : {}),
    ...(isEffort(effort) ? { effort } : {}),
    ...(isChatMode(mode) ? { mode } : {}),
    ...(typeof myFiles === "boolean" ? { myFiles } : {}),
    ...(folder === null || (isRecord(folder) && typeof folder.id === "string" && typeof folder.name === "string") ? { folder: folder as ChatFocus | null } : {}),
  };
}

/** A stored draft, or nothing where it can't be read (another version's, or changed by hand). */
export function fromStored(value: unknown): Draft {
  if (!isRecord(value)) return EMPTY;
  const { text, files, uploads, picks, made } = value;
  return {
    ...EMPTY,
    text: typeof text === "string" ? text : "",
    files: listOf<PickedFile>(files, (file) => typeof file.id === "string"),
    uploads: listOf<ChatUpload>(uploads, (upload) => typeof upload.key === "string" && typeof upload.nodeId === "string" && typeof upload.name === "string" && upload.status === "done"),
    picks: storedPicks(picks),
    made: isRecord(made) && typeof made.id === "string" ? { id: made.id, folderId: typeof made.folderId === "string" ? made.folderId : null } : null,
  };
}

/** Where drafts are kept between page loads. */
export interface DraftStorage {
  load(key: string): unknown;
  save(key: string, draft: StoredDraft | null): void;
  /** The keys it holds a draft under. */
  keys(): string[];
}

export class DraftStore {
  readonly #drafts = new Map<string, Draft>();
  readonly #listeners = new Set<() => void>();
  readonly #making = new Map<string, Promise<MadeChat>>();
  readonly #senders = new Map<string, DraftSender>();
  readonly #storage: DraftStorage | undefined;
  readonly #letGo: (upload: ChatUpload) => void;

  /** `letGo` hears of an upload that left its draft for good: its thumbnail isn't needed any more. */
  constructor(storage?: DraftStorage, letGo: (upload: ChatUpload) => void = () => undefined) {
    this.#storage = storage;
    this.#letGo = letGo;
  }

  get = (key: string): Draft => {
    let draft = this.#drafts.get(key);
    if (!draft) {
      draft = fromStored(this.#storage?.load(key));
      this.#drafts.set(key, draft);
    }
    return draft;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(key: string, next: Draft): void {
    const before = this.#drafts.get(key);
    // Changed since it was sent: it is another message, and the person says when that one goes.
    const draft = next.asked && before?.asked && !sameMessage(before, next) ? { ...next, asked: null } : next;
    this.#drafts.set(key, draft);
    this.#storage?.save(key, toStored(draft));
    for (const listener of this.#listeners) listener();
    if (draft.asked) this.#setOut(key);
  }

  /** Sends the message that waits, once nothing holds it. */
  #setOut(key: string): void {
    const draft = this.get(key);
    const sender = this.#senders.get(key);
    if (!draft.asked || !sender || draft.sending || uploadsPending(draft.uploads) || !sender.free()) return;
    this.#set(key, { ...draft, asked: null });
    sender.send(draft.asked.delivery);
  }

  // ------------------------------------------------------------------ writing

  /** The field's own changes. While a new chat's first message is on its way, its words stay as they went. */
  write(key: string, text: string): void {
    const draft = this.get(key);
    if (draft.text !== text && !draft.sending?.held) this.#set(key, { ...draft, text, suggested: false });
  }

  /** Words the page puts in the field in place of what is there, for the person to send or type over. */
  suggest(key: string, text: string): void {
    const draft = this.get(key);
    if (!draft.sending?.held) this.#set(key, { ...draft, text, suggested: text !== "" });
  }

  pick(key: string, picks: Partial<DraftPicks>): void {
    const draft = this.get(key);
    this.#set(key, { ...draft, picks: { ...draft.picks, ...picks } });
  }

  addFiles(key: string, files: readonly PickedFile[]): void {
    const draft = this.get(key);
    this.#set(key, { ...draft, files: joinFiles(draft.files, files) });
  }

  removeFile(key: string, id: string): void {
    const draft = this.get(key);
    this.#set(key, { ...draft, files: draft.files.filter((file) => file.id !== id) });
  }

  /**
   * Words or files from another part of the app: a queued message taken back to edit, "Use in a
   * chat", "Add to chat". What is typed already stays, before or after them; the field takes the focus.
   */
  put(key: string, message: Partial<DraftMessage>, where: "first" | "last"): void {
    const draft = this.get(key);
    const put: DraftMessage = { text: message.text ?? "", files: message.files ?? [], uploads: message.uploads ?? [] };
    const joined = where === "first" ? joinMessages(put, draft) : joinMessages(draft, put);
    this.#set(key, { ...draft, ...joined, suggested: draft.suggested && !put.text, cue: true });
  }

  /** The box that writes here takes the focus, now or once it is on screen. */
  focus(key: string): void {
    this.put(key, {}, "last");
  }

  /** The field took the focus for what was put there. */
  cueTaken(key: string): void {
    const draft = this.get(key);
    if (draft.cue) this.#set(key, { ...draft, cue: false });
  }

  // ------------------------------------------------------------------ files from outside

  /** What happened to an upload, wherever its draft has gone meanwhile (./draft-uploads.ts). */
  uploadChanged(action: Exclude<UploadAction, { type: "add" } | { type: "clear" }>): void {
    for (const [key, draft] of this.#drafts) {
      const upload = draft.uploads.find((each) => each.key === action.key);
      if (!upload) continue;
      this.#set(key, { ...draft, uploads: uploadsReducer([...draft.uploads], action) });
      if (action.type === "remove") this.#letGo(upload);
    }
  }

  addUploads(key: string, uploads: readonly ChatUpload[]): void {
    const draft = this.get(key);
    this.#set(key, { ...draft, uploads: [...draft.uploads, ...uploads] });
  }

  /** The chat that holds a new chat's files: made once, however many files come at once. A failed try is forgotten. */
  chatFor(key: string, make: () => Promise<MadeChat>): Promise<MadeChat> {
    const { made } = this.get(key);
    if (made) return Promise.resolve(made);
    let making = this.#making.get(key);
    if (!making) {
      making = make()
        .then((chat) => {
          this.keepMade(key, chat);
          return chat;
        })
        .finally(() => this.#making.delete(key));
      this.#making.set(key, making);
    }
    return making;
  }

  /** The chat already made for a new chat's files, or being made right now; null when there is none. */
  async madeFor(key: string): Promise<MadeChat | null> {
    return this.get(key).made ?? (await this.#making.get(key)?.catch(() => null)) ?? null;
  }

  keepMade(key: string, made: MadeChat): void {
    this.#set(key, { ...this.get(key), made });
  }

  /** That chat is gone (deleted from the chats meanwhile), and the files in it with it. */
  forgetMade(key: string, why: string): void {
    const draft = this.get(key);
    const lost = (uploads: readonly ChatUpload[]) => uploads.map((upload) => (upload.status === "done" ? { ...upload, status: "failed" as const, nodeId: null, error: why } : upload));
    this.#set(key, {
      ...draft,
      made: null,
      uploads: lost(draft.uploads),
      sending: draft.sending ? { ...draft.sending, uploads: lost(draft.sending.uploads) } : null,
    });
  }

  // ------------------------------------------------------------------ sending

  /** Who sends what is written here from now on: the box on screen, as it was last drawn. */
  sendWith(key: string, sender: DraftSender): void {
    this.#senders.set(key, sender);
    this.#setOut(key);
  }

  /** The person sends what is written: it sets out now, or as soon as nothing holds it, with what the page says at this moment. Changing it takes that back. */
  ask(key: string, delivery?: DeliveryMode, { about, focusId }: { about?: BoxAbout | null; focusId?: string | null } = {}): void {
    const draft = this.get(key);
    if (draft.text.trim() === "" || draft.sending?.held) return;
    this.#set(key, { ...draft, asked: { ...(delivery ? { delivery } : {}), ...(about ? { about } : {}), ...(focusId ? { focusId } : {}) } });
  }

  /** It doesn't go by itself any more: the person took away what it is about, or the box went before it had loaded. Its words stay. */
  unask(key: string): void {
    const draft = this.get(key);
    if (draft.asked) this.#set(key, { ...draft, asked: null });
  }

  /** What held a message may be over: there is a connection again, or its box has loaded. */
  retry(): void {
    for (const key of [...this.#drafts.keys()]) this.#setOut(key);
  }

  /**
   * Takes the message to send it; null while there is nothing to send, a file is still on its way, or
   * one is being sent, so two quick Enters send one message. `held` leaves its words in the field
   * until it went; otherwise the field is free for the next one at once.
   */
  take(key: string, { held }: { held: boolean }): DraftMessage | null {
    const draft = this.get(key);
    if (draft.sending || draft.text.trim() === "" || uploadsPending(draft.uploads)) return null;
    const message: DraftMessage = { text: draft.text, files: draft.files, uploads: draft.uploads };
    this.#set(key, { ...draft, ...(held ? {} : { text: "", files: [], uploads: [] }), asked: null, suggested: false, sending: { ...message, held } });
    return message;
  }

  /** It went, in a chat that exists: what was picked there stays picked. */
  sent(key: string): void {
    const draft = this.get(key);
    for (const upload of draft.sending?.uploads ?? []) this.#letGo(upload);
    this.#set(key, { ...draft, ...besides(draft), sending: null });
  }

  /**
   * It went, and made the chat `made`: what came in meanwhile goes on there, with the agent and effort
   * the message went with (`answers`), and the next new chat starts from the defaults. What was picked
   * since it set out with `went` is for that chat where the box goes on to it (`goesOn`), and is the
   * answer, for the caller to keep where a chat's own picks are kept. A box that stays where it is has
   * it for its next chat.
   */
  madeChat(key: string, made: string, { went, answers, goesOn }: { went: DraftPicks; answers: DraftPicks; goesOn: boolean }): DraftPicks {
    const draft = this.get(key);
    for (const upload of draft.sending?.uploads ?? []) this.#letGo(upload);
    const since = picksSince(draft.picks, went);
    const there = this.get(made);
    const picks = { ...answers, ...(goesOn && since.agentId ? { agentId: since.agentId } : {}), ...(goesOn && since.effort ? { effort: since.effort } : {}), ...there.picks };
    this.#set(made, { ...there, ...joinMessages(there, besides(draft)), picks, cue: there.cue || draft.cue });
    this.#set(key, goesOn ? EMPTY : { ...EMPTY, picks: since });
    return goesOn ? since : {};
  }

  /** It couldn't go: it is back in the field, before what was typed since. */
  giveBack(key: string): void {
    const draft = this.get(key);
    const { sending } = draft;
    if (!sending) return;
    this.#set(key, { ...draft, ...(sending.held ? {} : joinMessages(sending, draft)), sending: null });
  }

  /**
   * A message that came back went another way (asked to go over a budget): the field lets go of its
   * words and files, and keeps what was typed after them.
   */
  release(key: string, content: string, fileIds: readonly string[]): void {
    const draft = this.get(key);
    const text = wordsWithout(draft.text.trim(), content.trim());
    if (!content.trim() || text === draft.text.trim()) return;
    this.#set(key, {
      ...draft,
      text,
      files: draft.files.filter(({ id }) => !fileIds.includes(id)),
      uploads: draft.uploads.filter((upload) => !upload.nodeId || !fileIds.includes(upload.nodeId)),
    });
  }

  // ------------------------------------------------------------------ moving between chats

  /** The box left a chat that doesn't exist yet. With nothing written in it, the next one starts from the defaults. */
  leave(key: string): void {
    const draft = this.get(key);
    if (isBlank(draft) && !draft.sending && (draft.suggested || Object.keys(draft.picks).length > 0)) this.#set(key, { ...draft, text: "", suggested: false, picks: {} });
  }

  /**
   * A chat is on screen. If it was made for a new chat's files, and opened from the list before its
   * first message went, what was written for it belongs to it: that moves here, and the answer is what
   * was picked for it, for the caller to keep where a chat's own picks are kept. Null otherwise.
   */
  arrive(chatId: string): DraftPicks | null {
    // After a reload that draft may not have been on screen yet.
    for (const key of new Set([...this.#drafts.keys(), ...(this.#storage?.keys() ?? [])])) {
      const draft = this.get(key);
      if (key === chatId || draft.made?.id !== chatId || draft.sending) continue;
      const there = this.get(chatId);
      const { agentId, effort } = draft.picks;
      this.#set(chatId, { ...there, ...joinMessages(draft, there), picks: { ...(agentId ? { agentId } : {}), ...(effort ? { effort } : {}), ...there.picks }, asked: draft.asked ?? there.asked });
      this.#set(key, EMPTY);
      return draft.picks;
    }
    return null;
  }
}

const stores = new Map<string, DraftStore>();

/** The signed-in person's drafts in a workspace, kept in this tab. */
export function draftsOf(workspaceId: string): DraftStore {
  const base = `otterflo.chats.draft.${workspaceId}`;
  const prefix = personKey(base);
  let store = stores.get(prefix);
  if (!store) {
    store = new DraftStore(
      {
        load: (key) => {
          try {
            const raw = globalThis.sessionStorage?.getItem(`${prefix}.${key}`);
            return raw ? (JSON.parse(raw) as unknown) : null;
          } catch {
            return null;
          }
        },
        save: (key, draft) => {
          // Signing out forgets it all: a message that comes back after that isn't kept again.
          if (personKey(base) !== prefix) return;
          try {
            if (draft) globalThis.sessionStorage?.setItem(`${prefix}.${key}`, JSON.stringify(draft));
            else globalThis.sessionStorage?.removeItem(`${prefix}.${key}`);
          } catch {
            // Private windows and full storage: the draft lives as long as this page.
          }
        },
        keys: () => {
          try {
            return Object.keys(globalThis.sessionStorage ?? {}).flatMap((name) => (name.startsWith(`${prefix}.`) ? [name.slice(prefix.length + 1)] : []));
          } catch {
            return [];
          }
        },
      },
      ({ preview }) => {
        if (preview && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(preview);
      },
    );
    const made = store;
    onConnectionChange(() => {
      if (isOnline()) made.retry();
    });
    stores.set(prefix, store);
  }
  return store;
}

/** The draft under `key`, as it changes. */
export function useDraft(drafts: DraftStore, key: string): Draft {
  const read = () => drafts.get(key);
  return useSyncExternalStore(drafts.subscribe, read, read);
}

/**
 * One part of the draft, for what shows only that and needn't be drawn again with every key: `part`
 * answers the same value while nothing it reads has changed.
 */
export function useDraftPart<T>(drafts: DraftStore, key: string, part: (draft: Draft) => T): T {
  const read = () => part(drafts.get(key));
  return useSyncExternalStore(drafts.subscribe, read, read);
}
