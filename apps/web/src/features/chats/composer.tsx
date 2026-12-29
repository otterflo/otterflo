import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { HugeiconsIcon, Upload01Icon, UserLock01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { membersQuery } from "@/lib/api/queries";
import { useOnline } from "@/lib/online";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode, listFiles } from "@/lib/tree/tree-state";
import { fromChatsStorage } from "@/features/files/from-chats";
import { CHAT_FILE_DRAG_TYPE, decodeDraggedChatFile, type DraggedChatFile, isPrivateRootId } from "@/features/files/my-files";
import type { AccessChoice, MyFilesChoice } from "./access-menu";
import { AddMenu } from "./add-menu";
import { takesAttachRequests } from "./attach-requests";
import { fitField, onWidthChange } from "./auto-grow";
import type { AboutHere } from "./box-about";
import { AboutLine, ChipRow, FileChip, UploadChip } from "./box-chips";
import { comboboxFieldProps } from "./combobox";
import { DictationControl, sameDraft, type SaidFor } from "./dictation/dictation-control";
import { insertDictation } from "./dictation/insert-text";
import { uploadsOf } from "./draft-uploads";
import { draftsOf, holdsMessage, ridingFiles, roomIn, useDraft } from "./drafts";
import { DROPS_IN_BOX, useDropsAround, type FileDrag } from "./drops-around";
import { EffortChip } from "./effort-chip";
import { useFitBox } from "./fit-box";
import { FocusChip, type FocusChoice } from "./focus-chip";
import { boxKeyAction, STOP_SHORTCUT } from "./keys";
import { insertName, mentionAt, removeMention, type Mention } from "./mention";
import { MentionList, mentionOptions, repeatedNames, useListPlace, type Mentionable, type MentionOption } from "./mention-list";
import { ModeChip, type ModeChoice } from "./mode-chip";
import type { PickerRow, TriggerLabel } from "./model-list";
import { ModelPicker, type EffortChoice } from "./model-picker";
import type { DeliveryMode } from "./run-messages";
import type { StopBlock } from "./run-state";
import { SendButton, StopButton } from "./send-button";
import { QueueButton, sendTip } from "./steer-send";
import { admit, carriesFiles, filesFromDrop, imagesFromPaste, refusalNote, uploadsPending } from "./uploads";
import type { WhereChoice } from "./where-menu";

/*
 * The message box (docs/guide/files-and-chats.md, "The message box"), the same one everywhere: in
 * the chat beside a page, in a chat alone, and on Home for a chat that doesn't exist yet. On top what
 * the message is about and the files that ride along, then the words, then one row: what can be added,
 * the folder and the mode at the left; the model, its effort, the microphone and Send at the right.
 * Its own width decides how it looks: from 600 px on it is the large one, and what doesn't fit in the
 * row goes in a fixed order (./fit-box.ts).
 *
 * What is written is in the drafts (./drafts.ts), so nothing here is lost when the person moves, and
 * what is picked comes from ./use-chat-composer.ts, which also sends. Enter is never lost either: what
 * can't go yet waits in its draft, and the line under the words says what for.
 */

export type { EffortChoice, WhereChoice };
export { StopButton, UploadChip };

/** The model picker's list and what is picked (./model-picker.tsx). */
export interface PickerChoice {
  rows: readonly PickerRow[];
  picked: string | null;
  label: TriggerLabel;
  favorites: readonly string[];
  onToggleFavorite: (key: string) => void;
  effort: EffortChoice | null;
  onPick: (row: PickerRow) => void;
  onManage: () => void;
  /** Opened from outside ("Start elsewhere" where there's only one place). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export interface ComposerProps {
  workspaceId: string;
  /** The draft it writes in (./drafts.ts): the chat's id, or a name for a chat that doesn't exist yet. */
  draftKey: string;
  /** The chat panel's own box: files added from elsewhere come to it before any other (./attach-requests.ts). */
  inPanel?: boolean;
  /** The chat that files from outside go to: its id, the chat made first when there's none yet. */
  chatFor: () => Promise<string>;
  /** What the next message is about; null while the chat stands alone. */
  about?: AboutHere | null;
  /** "Use Private files" for this chat's runs (contracts/product-api.md, "Runs and My files"). */
  myFiles?: MyFilesChoice | null;
  /** The run's mode (./mode.ts): Auto, Ask or Plan first. */
  mode?: ModeChoice | null;
  /** The chat's folder (./focus-chip.tsx); null where the server has none. */
  focus?: FocusChoice | null;
  /** Who can see the chat (./access-menu.tsx). */
  access?: AccessChoice | null;
  /** The chat is shared with others: what a run finds in My files is hidden from them, and the box says so. */
  shared?: boolean;
  picker: PickerChoice;
  /** The built-in agent's effort beside its model; null where it doesn't apply. */
  effort?: EffortChoice | null;
  /** Where the message's run goes: "Runs on" in the plus menu. */
  where?: WhereChoice | null;
  /** That menu, asked for from outside ("Start elsewhere" on a run its runner ended, W103). */
  whereMenuOpen?: boolean;
  onWhereMenuOpenChange?: (open: boolean) => void;
  /** An agent is at work in this chat: Stop shows while nothing is written, and Send steers the agent. */
  running: boolean;
  /** That agent, by name: a message sent now is for it, whichever agent the box shows for the next run. */
  atWork?: string | null;
  /**
   * The run at work is someone else's: a message sent now waits for it to end and starts the next
   * run, for this person (./run-messages.ts). Send says so, and there's nothing to queue.
   */
  heldForNext?: boolean;
  stopping: boolean;
  onStop: () => void;
  /** This person may not stop the run (a member, someone else's run): Stop shows off, saying who can. */
  stopDisabledReason?: string | null;
  /** Who can stop it instead, for the popover on the disabled Stop (W31). */
  stopBlockedBy?: StopBlock | null;
  /** Sends what is written, now or once nothing holds it. */
  onSend: (delivery?: DeliveryMode) => void;
  /** Who gets the next message, where other people write too: only the people, or `agent` as well. Null in a chat of one's own. */
  audience?: { people: boolean; agent: string } | null;
  /** The people and agents "@" offers before the files. */
  mentionable?: readonly Mentionable[];
  placeholder: string;
  /** Takes the focus when it turns true, and again for every new number. */
  autoFocus?: boolean | number;
  /** Whether a message is in the box or on its way from it: words, files, dictation (./keys.ts). */
  onWriting?: (writing: boolean) => void;
}

const NOBODY: readonly Mentionable[] = [];

/** How long a message may take to go before the box says that it is on its way. */
const SLOW_MS = 800;

/** The quiet lines above and under the words. */
const NOTE = "px-1.5 text-xs leading-4 text-muted-foreground @min-[600px]/composer:px-2";

export function Composer({
  workspaceId,
  draftKey,
  inPanel = false,
  chatFor,
  about: aboutHere = null,
  myFiles = null,
  mode = null,
  focus = null,
  access = null,
  shared = false,
  picker,
  effort = null,
  where = null,
  whereMenuOpen,
  onWhereMenuOpenChange,
  running,
  atWork = null,
  heldForNext = false,
  stopping,
  onStop,
  stopDisabledReason,
  stopBlockedBy,
  onSend,
  audience = null,
  mentionable = NOBODY,
  placeholder,
  autoFocus = false,
  onWriting,
}: ComposerProps) {
  const drafts = draftsOf(workspaceId);
  const fromOutside = uploadsOf(workspaceId);
  const draft = useDraft(drafts, draftKey);
  const { text, uploads, sending, asked } = draft;
  const tree = useTreeState();
  const platform = useKbdPlatform();
  const online = useOnline();

  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const listId = `mentions-${useId().replace(/:/g, "")}`;

  const [caret, setCaret] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionClosedAt, setMentionClosedAt] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Whose words the microphone takes down: they go to that draft, also when the person changes the chat or the workspace meanwhile.
  const [dictation, setDictation] = useState<{ state: "idle" | "recording" | "transcribing"; saidFor: SaidFor }>({ state: "idle", saidFor: { workspaceId, draftKey } });
  const dictating = dictation.state !== "idle" && sameDraft(dictation.saidFor, { workspaceId, draftKey });

  // Another draft, in another workspace's box on Home too: nothing of the last one's caret, list or notes goes with it.
  const here = `${workspaceId}/${draftKey}`;
  const [shown, setShown] = useState(here);
  if (shown !== here) {
    setShown(here);
    setCaret(0);
    setMentionClosedAt(null);
    setNote(null);
  }

  const about = aboutHere?.about ?? null;
  const files = useMemo(() => ridingFiles({ files: draft.files, uploads }, about?.id), [draft.files, uploads, about?.id]);
  const room = roomIn({ files, uploads }, about?.id ?? null);
  /** A new chat's first message is on its way: its words stay as they went, and nothing is added to them. */
  const held = sending?.held === true;

  // ------------------------------------------------------------------ what the line under the words says

  const uploading = uploadsPending(uploads);
  const slow = useSlow(sending !== null && !held);
  const status = dictating
    ? dictation.state === "recording"
      ? "Listening. Click the mic again to stop, or press Esc to cancel."
      : "Turning your words into text"
    : !online
      ? asked
        ? "No connection. Sends when it's back."
        : "No connection. Messages wait here."
      : asked && uploading
        ? asked.delivery === "follow_up"
          ? "Queues once the files are uploaded"
          : "Sends once the files are uploaded"
        : asked && sending
          ? "Sends after the one before it"
          : slow
            ? "Sending"
            : null;

  // ------------------------------------------------------------------ the field

  // It grows with its words, and is measured again when its width changes: the column appears, is
  // resized, or shows another chat.
  const says = status !== null;
  useLayoutEffect(() => {
    if (field.current) fitField(field.current);
  }, [text, says]);
  useEffect(() => {
    const element = field.current;
    return element ? onWidthChange(element, () => fitField(element)) : undefined;
  }, []);

  /** Where the caret goes once the field shows its new words. */
  const caretTo = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caretTo.current === null) return;
    field.current?.setSelectionRange(caretTo.current, caretTo.current);
    caretTo.current = null;
  });
  const write = (next: string, at: number) => {
    drafts.write(draftKey, next);
    caretTo.current = at;
    setCaret(at);
  };
  // What was written here before goes on at its end.
  useLayoutEffect(() => {
    const element = field.current;
    element?.setSelectionRange(element.value.length, element.value.length);
  }, [here]);

  useEffect(() => {
    if (autoFocus) field.current?.focus();
  }, [autoFocus]);
  // Files added from elsewhere ("Add to chat" on a file's tab).
  useEffect(() => takesAttachRequests({ inPanel, attach: (id) => drafts.put(draftKey, { files: [{ id }] }, "last") }), [inPanel, drafts, draftKey]);
  // The page's own words, a suggestion: all of them are selected in a field that has the focus, so typing replaces them.
  useEffect(() => {
    if (draft.suggested && field.current && field.current === document.activeElement) field.current.select();
  }, [draft.suggested, text]);
  // Something was put here from elsewhere (a queued message taken back, "Add to chat"): the person goes on in the field.
  useEffect(() => {
    if (!draft.cue) return;
    drafts.cueTaken(draftKey);
    // After the menu that asked has closed and let go of the focus.
    window.setTimeout(() => {
      const element = field.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(element.value.length, element.value.length);
      element.scrollTop = element.scrollHeight;
    }, 0);
  }, [draft.cue, drafts, draftKey]);

  // ------------------------------------------------------------------ the @ list

  const mention = useMemo<Mention | null>(() => {
    const found = held ? null : mentionAt(text, caret);
    return found && found.start !== mentionClosedAt ? found : null;
  }, [text, caret, mentionClosedAt, held]);
  const options = useMemo<MentionOption[]>(() => {
    if (!mention) return [];
    const riding = new Set([about?.id, ...files.map(({ id }) => id)]);
    return mentionOptions(mention.query, mentionable, tree.loaded ? listFiles(tree).filter(({ node }) => !riding.has(node.id)) : []);
  }, [mention, mentionable, tree, files, about?.id]);
  useEffect(() => setMentionIndex(0), [mention?.query, mention?.start]);
  const place = useListPlace(box, mention !== null);
  // Two people of one name are told apart by their address, which the workspace's list of people has.
  const twice = useMemo(() => repeatedNames(mentionable), [mentionable]);
  const members = useQuery({ ...membersQuery(workspaceId), enabled: twice.size > 0, staleTime: 60_000 });
  const detailOf = (option: MentionOption): string | null => {
    if (option.kind === "file") {
      return ancestorsOf(tree, option.id)
        .map((ancestor) => ancestor.name)
        .join(" / ");
    }
    return option.kind === "person" && twice.has(option.name) ? (members.data?.find((member) => member.userId === option.id)?.email ?? null) : null;
  };

  const pick = (option: MentionOption) => {
    if (!mention) return;
    const next = option.kind === "file" ? removeMention(text, mention) : insertName(text, mention, option.name);
    if (option.kind === "file") {
      if (room > 0) drafts.addFiles(draftKey, [{ id: option.id, name: option.name }]);
      setNote(room > 0 ? null : refusalNote(1, 0));
    }
    write(next.text, next.caret);
    setMentionClosedAt(null);
    field.current?.focus();
  };
  const startMention = () => {
    const at = field.current?.selectionStart ?? text.length;
    const before = text.slice(0, at);
    const insert = before && !/\s$/.test(before) ? " @" : "@";
    write(before + insert + text.slice(at), at + insert.length);
    setMentionClosedAt(null);
    field.current?.focus();
  };

  // ------------------------------------------------------------------ files from outside

  /** Pasted, dropped or picked files: as many as the message has room for, each uploading at once. */
  const addFiles = (added: readonly File[], folders = 0) => {
    if (held) return;
    const { taken, refused } = admit(room, added);
    setNote(refusalNote(refused, folders));
    fromOutside.add(draftKey, taken, chatFor);
  };
  /** Upload files (the plus menu, ⌘U): the computer's file picker, then the same path as a drop. */
  const openUpload = () => fileInput.current?.click();
  const onChosen = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.target.files ?? []);
    // The same files can be picked again later.
    event.target.value = "";
    addFiles(chosen);
    field.current?.focus();
  };
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const images = imagesFromPaste(event.clipboardData, new Date());
    if (images.length === 0) return;
    // A screenshot is only an image; a copy that also has text (from a document) pastes its text too.
    if (!Array.from(event.clipboardData.types).includes("text/plain")) event.preventDefault();
    addFiles(images);
  };
  /** A file dragged from From chats: copied into this chat's files, as a dropped file is (contracts/product-api.md, "From chats"). */
  const addChatFile = async (dragged: DraggedChatFile) => {
    const from = fromChatsStorage(workspaceId);
    if (!from) return;
    try {
      const { blob, mediaType } = await from.getContent(dragged.nodeId);
      addFiles([new File([blob], dragged.name, { type: mediaType ?? dragged.mediaType ?? blob.type })]);
    } catch {
      setNote(`“${dragged.name}” couldn't be read. Try again.`);
    }
  };
  const takesDrag = ({ dataTransfer }: Pick<DragEvent, "dataTransfer">) => {
    const types = Array.from(dataTransfer.types);
    return carriesFiles(types) || types.includes(CHAT_FILE_DRAG_TYPE);
  };
  /** The page around the box that takes files for it (`DROPS_IN_BOX`), or the box alone. */
  const around = () => box.current?.closest(`[${DROPS_IN_BOX}]`) ?? box.current;
  const dragProps = {
    onDragEnter: (event: FileDrag) => {
      if (!takesDrag(event)) return;
      event.preventDefault();
      setDragging(!held);
    },
    onDragOver: (event: FileDrag) => {
      if (!takesDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = held ? "none" : "copy";
      if (!dragging && !held) setDragging(true);
    },
    onDragLeave: (event: FileDrag) => {
      // Only when the pointer leaves what takes them, not when it moves between its parts.
      if (!around()?.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (event: FileDrag) => {
      setDragging(false);
      if (!takesDrag(event)) return;
      event.preventDefault();
      const chatFile = decodeDraggedChatFile(event.dataTransfer.getData(CHAT_FILE_DRAG_TYPE));
      if (chatFile) void addChatFile(chatFile);
      else {
        const { files: dropped, folders } = filesFromDrop(event.dataTransfer);
        addFiles(dropped, folders);
      }
      field.current?.focus();
    },
  };
  useDropsAround(box, dragProps);

  // ------------------------------------------------------------------ dictation

  /** Its words go in at the caret; those said for another chat, or on another workspace's Home, at the end of what is written there. */
  const insertSpoken = (spoken: string, saidFor: SaidFor) => {
    const its = draftsOf(saidFor.workspaceId);
    const written = its.get(saidFor.draftKey).text;
    const element = sameDraft(saidFor, { workspaceId, draftKey }) ? field.current : null;
    const from = element?.selectionStart ?? written.length;
    const next = insertDictation(written, from, element?.selectionEnd ?? from, spoken);
    if (!element) {
      its.write(saidFor.draftKey, next.value);
      return;
    }
    write(next.value, next.caret);
    element.focus();
  };

  // ------------------------------------------------------------------ sending

  const hasText = text.trim() !== "";
  const canSend = hasText && !dictating && !asked && !held;
  /** An agent gets it: in a chat of one's own always, among others when it is named. */
  const forAgent = !audience?.people;
  const steers = running && forAgent && !heldForNext;
  const queues = steers && hasText;

  const send = (delivery?: DeliveryMode) => {
    // While the microphone listens, or its words are on their way, the message isn't whole yet.
    if (dictating) return;
    setNote(null);
    onSend(delivery);
  };

  /**
   * What a click on a round button does. The button goes off, or another takes its place, and the
   * keyboard would be nowhere: the next words would be lost, and ⌘↵ would answer what is open on the page.
   * On a touch screen it is left alone: the keyboard would come up over the chat.
   */
  const thenType = (press: () => void) => {
    press();
    if (!globalThis.matchMedia?.("(pointer: coarse)").matches) field.current?.focus();
  };
  /** The second half of a double click on Send, which stood here until its first half, stops nothing. */
  const clickStop = ({ detail }: { detail: number }) => thenType(() => detail !== 2 && onStop());

  useShortcut(row, STOP_SHORTCUT, onStop, { enabled: running && !stopping && !stopDisabledReason });

  // The chat's keys for a waiting card ask this: over a message they are never an answer (./keys.ts).
  const writing = holdsMessage(draft, dictating);
  useLayoutEffect(() => {
    onWriting?.(writing);
    return () => onWriting?.(false);
  }, [writing, onWriting]);

  /** × on "About", or Esc: the page's own file goes for good, also when it was added to the message by name ("Ask about this file"). */
  const takeAboutAway = () => {
    if (about && !about.parts?.length && draft.files.some(({ id }) => id === about.id)) drafts.removeFile(draftKey, about.id);
    aboutHere?.clear();
  };

  // Taken on their way down: a button's shortcut listens on the page around the box, so it would hear
  // ⌘↵ and Esc before the field's own handler did.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as Node;
    const inField = target === field.current;
    const action = boxKeyAction(event.nativeEvent, {
      from: inField ? "field" : event.currentTarget.contains(target) ? "button" : "menu",
      mentionOpen: inField && mention !== null,
      running: running && forAgent,
      platform,
      hasText,
      about: about !== null,
      empty: !writing,
    });
    if (!action) return;
    event.preventDefault();
    switch (action) {
      case "send":
        send();
        break;
      case "queue":
        send("follow_up");
        break;
      case "upload":
        openUpload();
        break;
      case "mention-next":
        setMentionIndex((index) => (options.length ? (index + 1) % options.length : 0));
        break;
      case "mention-previous":
        setMentionIndex((index) => (options.length ? (index - 1 + options.length) % options.length : 0));
        break;
      case "mention-pick": {
        const option = options[mentionIndex];
        if (option) pick(option);
        // Nothing is called that, so it is only a word with an "@": Enter sends, as ever.
        else if (tree.loaded && event.key === "Enter") send();
        else setMentionClosedAt(mention?.start ?? null);
        break;
      }
      case "mention-close":
        event.stopPropagation();
        setMentionClosedAt(mention?.start ?? null);
        break;
      case "clear-about":
        event.stopPropagation();
        takeAboutAway();
        break;
    }
  };

  /** A press on an empty part of the box, or on a button that is off, is for its words. The lines around them can be selected. */
  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (event.defaultPrevented || event.button !== 0 || !event.currentTarget.contains(target) || target.closest("button, textarea, p")) return;
    event.preventDefault();
    field.current?.focus();
  };

  useFitBox(row, [focus?.value?.name, mode?.value, picker.label.text, effort?.value, running, queues, dictation.state].join("|"));

  // A run that reads My files in a shared chat: its answers are hidden from the others (contracts/chat-sharing.md).
  const isPrivate = (id: string) => isPrivateRootId(getNode(tree, id)?.rootId ?? "");
  const hidesFromOthers = shared && (Boolean(myFiles?.on) || files.some(({ id }) => isPrivate(id)) || (about?.kind === "node" && isPrivate(about.id)));

  return (
    <div className="@container/composer min-w-0">
      <div
        ref={box}
        data-slot="message-box"
        onKeyDownCapture={onKeyDown}
        onMouseDown={onMouseDown}
        {...dragProps}
        className={cn(
          "relative flex min-w-0 flex-col rounded-[16px] border border-input bg-card p-2.5 @min-[600px]/composer:rounded-[20px] @min-[600px]/composer:pt-4",
          dragging && "border-link",
        )}
      >
        {dragging ? (
          <div aria-hidden className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-1.5 rounded-[inherit] bg-tint text-sm font-medium text-tint-foreground">
            <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.75} className="size-4" />
            Drop files to attach
          </div>
        ) : null}
        {mention ? (
          <MentionList listId={listId} options={options} query={mention.query} activeIndex={mentionIndex} loaded={tree.loaded} onPick={pick} detailOf={detailOf} place={place} />
        ) : null}

        {about || files.length > 0 || uploads.length > 0 || note || hidesFromOthers ? (
          <div className="flex min-w-0 flex-col gap-2 pb-3">
            {about ? (
              <AboutLine
                about={about}
                workspaceId={workspaceId}
                onClear={() => {
                  takeAboutAway();
                  field.current?.focus();
                }}
              />
            ) : null}
            {files.length > 0 || uploads.length > 0 ? (
              <ChipRow>
                {files.map((file) => (
                  <FileChip
                    key={file.id}
                    file={file}
                    onRemove={() => {
                      drafts.removeFile(draftKey, file.id);
                      field.current?.focus();
                    }}
                  />
                ))}
                {uploads.map((upload) => (
                  <UploadChip
                    key={upload.key}
                    upload={upload}
                    onRemove={() => {
                      fromOutside.remove(upload, chatFor);
                      field.current?.focus();
                    }}
                  />
                ))}
              </ChipRow>
            ) : null}
            {note ? (
              <p role="status" className={NOTE}>
                {note}
              </p>
            ) : null}
            {hidesFromOthers ? (
              <p role="note" className={cn(NOTE, "flex items-start gap-1.5")}>
                <HugeiconsIcon icon={UserLock01Icon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0" />
                Others in this chat won't see what the agent finds in your files.
              </p>
            ) : null}
          </div>
        ) : null}

        <textarea
          ref={field}
          data-message-box
          aria-label="Message"
          dir="auto"
          rows={1}
          value={text}
          readOnly={held}
          placeholder={placeholder}
          onChange={(event) => {
            const { value } = event.target;
            const at = event.target.selectionStart ?? value.length;
            drafts.write(draftKey, value);
            setCaret(at);
            if (mentionClosedAt !== null && !mentionAt(value, at)) setMentionClosedAt(null);
          }}
          onPaste={onPaste}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
          onBlur={() => setMentionClosedAt(mention?.start ?? null)}
          onFocus={(event) => {
            setMentionClosedAt(null);
            const { currentTarget } = event;
            // After the click that gave it the focus has put the caret where it was, unless a key came first.
            if (drafts.get(draftKey).suggested) window.setTimeout(() => drafts.get(draftKey).suggested && currentTarget.select(), 0);
          }}
          // The @ list is a combobox popup: focus stays here, the highlighted option is the active descendant.
          {...comboboxFieldProps(listId, mention !== null, mentionIndex, options.length)}
          className={cn(
            "max-h-[228px] resize-none bg-transparent px-1.5 pt-px pb-[7px] text-[15px] leading-[22px] text-foreground caret-primary outline-none placeholder:text-muted-foreground @min-[600px]/composer:max-h-[248px] @min-[600px]/composer:px-2 @min-[600px]/composer:pt-0 @min-[600px]/composer:pb-2 @min-[600px]/composer:text-md @min-[600px]/composer:leading-6",
            // The line under the words takes the room that is free there anyway, so the box doesn't jump.
            says ? "min-h-[30px] @min-[600px]/composer:min-h-10" : "min-h-[52px] @min-[600px]/composer:min-h-[62px]",
          )}
        />
        <p role="status" className={cn(NOTE, "pb-1.5 empty:hidden")}>
          {status}
        </p>

        <input ref={fileInput} type="file" multiple hidden tabIndex={-1} aria-hidden onChange={onChosen} />
        <div ref={row} className="group/box-row flex h-8 min-w-0 items-center justify-between gap-1">
          <div className="flex shrink-0 items-center @min-[600px]/composer:gap-1">
            <span className="mr-1 flex @min-[600px]/composer:mr-0">
              <AddMenu
                onUpload={openUpload}
                onAddFiles={startMention}
                where={where}
                whereOpen={whereMenuOpen}
                onWhereOpenChange={onWhereMenuOpenChange}
                access={access}
                myFiles={myFiles}
                returnFocus={field}
              />
            </span>
            {focus ? <FocusChip workspaceId={workspaceId} choice={focus} returnFocus={field} /> : null}
            {mode ? <ModeChip choice={mode} returnFocus={field} /> : null}
          </div>
          <div className="flex shrink-0 items-center gap-1 group-data-[hide~=effort]/box-row:min-w-0 group-data-[hide~=effort]/box-row:shrink">
            <ModelPicker {...picker} returnFocus={field} />
            {effort ? <EffortChip choice={effort} returnFocus={field} /> : null}
            <DictationControl draftKey={draftKey} onText={insertSpoken} disabled={held} onStateChange={(state, saidFor) => setDictation({ state, saidFor })} returnFocus={field} />
            {queues ? <QueueButton disabled={!canSend} onQueue={() => thenType(() => send("follow_up"))} /> : null}
            {running && !hasText ? (
              <StopButton stopping={stopping} onStop={clickStop} disabledReason={stopDisabledReason} blockedBy={stopBlockedBy} reasonId={`${listId}-stop`} />
            ) : (
              <SendButton canSend={canSend} waiting={asked !== null || held || (slow && !hasText)} label={steers ? "Send now" : "Send"} tip={sendTip({ audience, running, heldForNext, atWork })} onSend={() => thenType(send)} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Whether something has been going on for longer than a moment. */
function useSlow(on: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      window.clearTimeout(timer);
      setSlow(false);
    };
  }, [on]);
  return on && slow;
}
