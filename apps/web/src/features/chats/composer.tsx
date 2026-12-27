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
  type ReactNode,
} from "react";
import { Button } from "@otterflo/ui/components/button";
import { CommandHighlight } from "@otterflo/ui/components/command";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowUp02Icon, Cancel01Icon, HugeiconsIcon, Shield01Icon, Upload01Icon, UserLock01Icon } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode, listFiles, type FileEntry } from "@/lib/tree/tree-state";
import { rankByMatch } from "@/shell/commands";
import type { ChatPanelFile } from "@/shell/slots";
import { displayNameAt, fileRole, fileRoleAt, pageStem } from "@/features/files/display-name";
import { fromChatsStorage } from "@/features/files/from-chats";
import { itemTitleOf } from "@/features/files/item-titles";
import { CHAT_FILE_DRAG_TYPE, decodeDraggedChatFile, type DraggedChatFile, isPrivateRootId } from "@/features/files/my-files";
import { NodeIcon } from "@/features/files/node-icon";
import { ItemIcon, iconNodeId } from "@/features/icons";
import { AddMenu } from "./add-menu";
import { DictationControl } from "./dictation/dictation-control";
import { insertDictation } from "./dictation/insert-text";
import { ModeChip, type ModeChoice } from "./mode-chip";
import { ModelPicker, type EffortChoice } from "./model-picker";
import type { PickerRow, TriggerLabel } from "./model-list";
import { FocusChip, useFocusOptions, type FocusChoice } from "./focus-chip";
import type { DeliveryMode } from "./run-messages";
import { HELD_TIP, QueueButton, SEND_NOW_TIP } from "./steer-send";
import { ToolsMenu, type AccessChoice, type MyFilesChoice } from "./tools-menu";
import { WhereChip, whereShown, type WhereChoice } from "./where-chip";
import { fitField, onWidthChange } from "./auto-grow";
import { subscribeAttachRequests, takeAttachRequests } from "./attach-requests";
import { comboboxFieldProps, comboboxOptionId } from "./combobox";
import { composerKeyAction, STOP_SHORTCUT } from "./keys";
import { mentionAt, removeMention, type Mention } from "./mention";
import type { StopBlock } from "./run-state";
import {
  admit,
  carriesFiles,
  type ChatUpload,
  filesFromDrop,
  imagesFromPaste,
  MAX_ATTACHMENTS,
  refusalNote,
  sizeLabel,
  uploadedIds,
  uploadsPending,
} from "./uploads";
import { useChatUploads } from "./use-chat-uploads";

/*
 * The composer (W04, W05; board 05; docs/guide/files-and-chats.md, "The message box"). Above the
 * box, the context row: the chat's focus (a teamspace or a project) and where its runs go. In the box, files ride along as
 * chips (the file in view, and any added with @ or +), then the text, then the tools row: +
 * (upload, or add files from the workspace), Tools (access, Private files), the model picker, and
 * at the right the mode, the mic and Send. ↵ sends and ⇧↵ adds a line. While an agent runs, Send
 * and Stop sit side by side: a message sent then steers it, or queues with ⌥↵. Files from outside
 * ride along too: an image pasted from the clipboard, files dropped on the box or picked with
 * Upload. Each uploads into the chat's own files first (./chat-uploader.ts), never the Files tree,
 * with its own chip, and Send waits for them (contracts/product-api.md, "Pasting and dropping files
 * into a message").
 */

const MAX_MENTIONS = 8;

export type { EffortChoice, WhereChoice };

export interface ComposerSubmit {
  content: string;
  attachments: string[];
  /** While an agent works: `steer` (↵, Send) or `follow_up` (the queue control, ⌥↵). Unset otherwise. */
  delivery?: DeliveryMode;
}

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

type DictationState = "idle" | "recording" | "transcribing";

export function Composer({
  workspaceId,
  activeFile,
  picker,
  where,
  whereMenuOpen,
  onWhereMenuOpenChange,
  focus = null,
  access = null,
  running,
  heldForNext = false,
  stopping,
  onStop,
  stopDisabledReason,
  stopBlockedBy,
  onSend,
  placeholder,
  disabled,
  disabledReason,
  draftKey,
  chatFor = null,
  myFiles = null,
  mode = null,
  shared = false,
  restore,
  release,
  onWriting,
}: {
  workspaceId: string;
  activeFile: ChatPanelFile | null;
  picker: PickerChoice;
  /** Where the message's run goes (W102), for owners and admins with runners: the Where chip. */
  where?: WhereChoice | null;
  /** The Where menu, opened from outside ("Start elsewhere" on a run its runner ended, W103). */
  whereMenuOpen?: boolean;
  onWhereMenuOpenChange?: (open: boolean) => void;
  /** The chat's focus, a teamspace or a project (./focus-chip.tsx); null where the server has no chat focus. */
  focus?: FocusChoice | null;
  /** Who can see the chat, in the Tools menu (./tools-menu.tsx). */
  access?: AccessChoice | null;
  /** An agent is at work in this chat: Stop shows next to Send. */
  running: boolean;
  /**
   * The run at work is someone else's: a message sent now waits for it to end and starts the next
   * run, for this person (./run-messages.ts). Send says so, and there's nothing to queue.
   */
  heldForNext?: boolean;
  stopping: boolean;
  onStop: () => void;
  /**
   * This person may not stop the run (a member, someone else's run): Stop shows off, saying who
   * can stop it. The final look waits for its board.
   */
  stopDisabledReason?: string | null;
  /** Who can stop it instead, for the popover on the disabled Stop (W31). */
  stopBlockedBy?: StopBlock | null;
  /** Resolves once the message is taken (sent or queued); rejects to give the text back. */
  onSend: (message: ComposerSubmit) => Promise<void>;
  placeholder: string;
  /** No sending here, for example a chat shared to view. */
  disabled?: boolean;
  disabledReason?: string;
  /** A new key (another chat) starts an empty composer. */
  draftKey: string;
  /**
   * The chat that pasted and dropped files go to: its id, the chat made first when there's none
   * yet. Without it, files can't be pasted or dropped here.
   */
  chatFor?: (() => Promise<string>) | null;
  /** "Use Private files" for this chat's runs (contracts/product-api.md, "Runs and My files"), in the Tools menu. */
  myFiles?: MyFilesChoice | null;
  /** The run's mode (./mode.ts): Auto, Ask or Plan first; hidden while sending is off. */
  mode?: ModeChoice | null;
  /** The chat is shared with others: what a run finds in My files is hidden from them, and the composer says so. */
  shared?: boolean;
  /** Text to put back in the field (a queued message taken back to edit, W31); a new `key` puts it again. */
  restore?: { key: number; text: string } | null;
  /**
   * A message that went another way (asked to go over a budget, W44): the field lets go of it and
   * the files picked for it, if it still holds that message. A new `key` does it again.
   */
  release?: { key: number; content: string } | null;
  /** Whether a message is in the field or on its way from it: words, files, dictation (./keys.ts). */
  onWriting?: (writing: boolean) => void;
}) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [caret, setCaret] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionClosedAt, setMentionClosedAt] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [dictation, setDictation] = useState<DictationState>("idle");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const listId = `mentions-${useId().replace(/:/g, "")}`;
  const stopReasonId = `${listId}-stop`;
  const platform = useKbdPlatform();
  const tree = useTreeState();
  const { workspace } = useActiveWorkspace();
  const { uploads, add: addUploads, remove: removeUpload, clear: clearUploads } = useChatUploads(draftKey, chatFor);
  const [dragging, setDragging] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // The Focus chip hides where the server has no projects list (404), and the row with it when Where hides too.
  const focusOptions = useFocusOptions(workspaceId, Boolean(focus));
  const showsFocus = Boolean(focus) && !focusOptions.missing;
  const showsWhere = whereShown(where) !== null;

  // Another chat: a fresh composer.
  const [loadedKey, setLoadedKey] = useState(draftKey);
  if (loadedKey !== draftKey) {
    setLoadedKey(draftKey);
    setText("");
    setPicked([]);
    setDismissed(null);
    setNote(null);
  }

  // A queued message taken back to edit fills the field once, and the field takes focus.
  const [restoredKey, setRestoredKey] = useState<number | null>(null);
  if (restore && restore.key !== restoredKey) {
    setRestoredKey(restore.key);
    setText(restore.text);
  }
  // A message asked about waits above the composer now: sending it from here would send it twice.
  const [releasedKey, setReleasedKey] = useState<number | null>(null);
  if (release && release.key !== releasedKey) {
    setReleasedKey(release.key);
    if (text.trim() === release.content.trim()) {
      setText("");
      setPicked([]);
    }
  }
  useEffect(() => {
    if (restoredKey === null) return;
    const element = textarea.current;
    element?.focus();
    element?.setSelectionRange(element.value.length, element.value.length);
  }, [restoredKey]);

  // Files asked in from elsewhere (a file tab's "Add to chat"): chips here, and the field focused.
  useEffect(() => {
    if (disabled) return;
    const take = () => {
      const ids = takeAttachRequests();
      if (!ids.length) return;
      setPicked((previous) => [...new Set([...previous, ...ids])]);
      setDismissed((previous) => (previous !== null && ids.includes(previous) ? null : previous));
      // After the menu that asked has closed and let go of the focus.
      window.setTimeout(() => textarea.current?.focus(), 0);
    };
    take();
    return subscribeAttachRequests(take);
  }, [disabled]);

  const riding = activeFile && activeFile.nodeId !== dismissed ? activeFile : null;
  const attachments = useMemo(() => {
    const ids = [...(riding ? [riding.nodeId] : []), ...picked];
    return [...new Set(ids)].slice(0, MAX_ATTACHMENTS);
  }, [riding, picked]);

  // A run that reads My files in a shared chat: its answers are hidden from the others (contracts/chat-sharing.md).
  const readsMyFiles = Boolean(myFiles?.on) || attachments.some((id) => isPrivateRootId(getNode(tree, id)?.rootId ?? ""));
  const myFilesNote = shared && readsMyFiles ? "Others in this chat won't see what the agent finds in your files." : null;

  const mention = useMemo<Mention | null>(() => {
    const found = mentionAt(text, caret);
    return found && found.start !== mentionClosedAt ? found : null;
  }, [text, caret, mentionClosedAt]);

  const matches = useMemo<FileEntry[]>(() => {
    if (!mention || !tree.loaded) return [];
    const all = listFiles(tree).filter((entry) => !attachments.includes(entry.node.id));
    if (!mention.query) return all.slice(0, MAX_MENTIONS);
    // Files by the names Files shows (W74): "launch-plan", not "launch-plan.md".
    const byName = rankByMatch(all, mention.query, (entry) => displayNameAt(entry.node.name, entry.path), MAX_MENTIONS).map(({ item }) => item);
    if (byName.length >= MAX_MENTIONS) return byName;
    const seen = new Set(byName.map((entry) => entry.node.id));
    const byPath = rankByMatch(
      all.filter((entry) => !seen.has(entry.node.id)),
      mention.query,
      (entry) => entry.path,
      MAX_MENTIONS - byName.length,
    ).map(({ item }) => item);
    return [...byName, ...byPath];
  }, [mention, tree, attachments]);

  useEffect(() => setMentionIndex(0), [mention?.query, mention?.start]);

  // The field grows with its text, up to about ten lines, and measures again when its width
  // changes (the column appearing, resized, swapped, another chat's tab); empty, it is one line.
  useLayoutEffect(() => {
    if (textarea.current) fitField(textarea.current);
  }, [text]);
  useEffect(() => {
    const element = textarea.current;
    return element ? onWidthChange(element, () => fitField(element)) : undefined;
  }, []);

  const syncCaret = () => setCaret(textarea.current?.selectionStart ?? 0);

  const pick = (entry: FileEntry) => {
    if (!mention) return;
    const next = removeMention(text, mention);
    setText(next.text);
    setPicked((previous) => [...previous, entry.node.id]);
    setMentionClosedAt(null);
    requestAnimationFrame(() => {
      const element = textarea.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(next.caret, next.caret);
      setCaret(next.caret);
    });
  };

  const uploading = uploadsPending(uploads);
  /** Files can be pasted and dropped: there's a chat (or one can be made) to hold them. */
  const takesFiles = !disabled && chatFor !== null;

  /** Pasted, dropped or picked files: as many as the message has room for, each uploading at once. */
  const addFiles = (files: readonly File[], folders = 0) => {
    if (!takesFiles) return;
    const { taken, refused } = admit(MAX_ATTACHMENTS - attachments.length - uploads.length, files);
    setNote(refusalNote(refused, folders));
    addUploads(taken);
  };

  /** Upload files (the + menu, ⌘U): the computer's file picker, then the same path as a drop. */
  const openUpload = () => {
    if (takesFiles) fileInput.current?.click();
  };
  const onPicked = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    // The same files can be picked again later.
    event.target.value = "";
    addFiles(files);
    textarea.current?.focus();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!takesFiles) return;
    const images = imagesFromPaste(event.clipboardData, new Date());
    if (images.length === 0) return;
    // A screenshot is only an image; a copy that also has text (from a document) pastes its text too.
    if (!Array.from(event.clipboardData.types).includes("text/plain")) event.preventDefault();
    addFiles(images);
  };

  /** A file dragged from From chats: copied into this chat's files, as a dropped file is (contracts/product-api.md, "From chats"). */
  const addChatFile = async (dragged: DraggedChatFile) => {
    const from = fromChatsStorage(workspace.id);
    if (!from) return;
    try {
      const { blob, mediaType } = await from.getContent(dragged.nodeId);
      addFiles([new File([blob], dragged.name, { type: mediaType ?? dragged.mediaType ?? blob.type })]);
    } catch {
      setNote(`“${dragged.name}” couldn't be read. Try again.`);
    }
  };
  const takesDrag = (types: readonly string[]) => carriesFiles(types) || types.includes(CHAT_FILE_DRAG_TYPE);

  const dragProps = {
    onDragEnter: (event: DragEvent<HTMLDivElement>) => {
      if (!takesFiles || !takesDrag(Array.from(event.dataTransfer.types))) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      if (!takesFiles || !takesDrag(Array.from(event.dataTransfer.types))) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      if (!dragging) setDragging(true);
    },
    onDragLeave: (event: DragEvent<HTMLDivElement>) => {
      // Only when the pointer leaves the box, not when it moves between the box's own parts.
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (event: DragEvent<HTMLDivElement>) => {
      setDragging(false);
      const chatFile = takesFiles ? decodeDraggedChatFile(event.dataTransfer.getData(CHAT_FILE_DRAG_TYPE)) : null;
      if (chatFile) {
        event.preventDefault();
        void addChatFile(chatFile);
        textarea.current?.focus();
        return;
      }
      if (!takesFiles || !carriesFiles(event.dataTransfer.types)) return;
      event.preventDefault();
      const { files, folders } = filesFromDrop(event.dataTransfer);
      addFiles(files, folders);
      textarea.current?.focus();
    },
  };

  // While the mic listens or its words are on their way, Send waits for them.
  const dictating = dictation !== "idle";

  // The chat's keys for a waiting card ask this: over a message they are never an answer.
  const writing = text !== "" || picked.length > 0 || uploads.length > 0 || sending || dictating;
  useLayoutEffect(() => {
    onWriting?.(writing);
    return () => onWriting?.(false);
  }, [writing, onWriting]);

  const send = async (delivery?: DeliveryMode) => {
    const content = text.trim();
    if (!content || sending || disabled || uploading || dictating) return;
    const kept = { text, picked, dismissed };
    setSending(true);
    setText("");
    setPicked([]);
    try {
      // The file in view keeps riding along (W04, W05) until the person removes its chip.
      await onSend({
        content,
        attachments: [...new Set([...attachments, ...uploadedIds(uploads)])].slice(0, MAX_ATTACHMENTS),
        ...(running ? { delivery: delivery ?? "steer" } : {}),
      });
      clearUploads();
      setNote(null);
    } catch {
      setText(kept.text);
      setPicked(kept.picked);
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const action = composerKeyAction(event.nativeEvent, { mentionOpen: Boolean(mention), running, platform, hasText: text.trim() !== "" });
    if (!action) return;
    event.preventDefault();
    switch (action) {
      case "send":
        void send();
        break;
      case "queue":
        void send("follow_up");
        break;
      case "upload":
        openUpload();
        break;
      case "mention-next":
        setMentionIndex((index) => (matches.length ? (index + 1) % matches.length : 0));
        break;
      case "mention-previous":
        setMentionIndex((index) => (matches.length ? (index - 1 + matches.length) % matches.length : 0));
        break;
      case "mention-pick": {
        const entry = matches[mentionIndex];
        if (entry) pick(entry);
        else setMentionClosedAt(mention?.start ?? null);
        break;
      }
      case "mention-close":
        setMentionClosedAt(mention?.start ?? null);
        break;
    }
  };

  const startMention = () => {
    const element = textarea.current;
    if (!element) return;
    const at = element.selectionStart ?? text.length;
    const before = text.slice(0, at);
    const insert = before && !/\s$/.test(before) ? " @" : "@";
    const next = before + insert + text.slice(at);
    setText(next);
    setMentionClosedAt(null);
    requestAnimationFrame(() => {
      element.focus();
      const position = at + insert.length;
      element.setSelectionRange(position, position);
      setCaret(position);
    });
  };

  /** Dictation's words go in at the caret, and the caret after them. */
  const insertSpoken = (spoken: string) => {
    const element = textarea.current;
    const at = element?.selectionStart ?? text.length;
    const next = insertDictation(text, at, element?.selectionEnd ?? at, spoken);
    setText(next.value);
    requestAnimationFrame(() => {
      if (!element) return;
      element.focus();
      element.setSelectionRange(next.caret, next.caret);
      setCaret(next.caret);
    });
  };

  const canSend = text.trim() !== "" && !sending && !disabled && !uploading && !dictating;
  const chips: ReactNode[] = attachments.map((nodeId) => {
    const node = getNode(tree, nodeId);
    // By what it is, as its tab says: a project.md its project, a MEMORY.md "Fernway memory" (features/files/item-titles.ts).
    const name = node ? itemTitleOf(node, tree) : riding?.nodeId === nodeId ? pageStem(riding.name) : "File";
    return (
      <span
        key={nodeId}
        className="flex h-[22px] max-w-60 items-center gap-1.5 rounded-sm border border-border bg-muted pr-1 pl-1.5 text-sm text-foreground"
      >
        <ItemIcon
          nodeId={node ? iconNodeId(node, fileRole(node, tree)) : nodeId}
          size="xs"
          fallback={
            <NodeIcon
              name={node?.name ?? name}
              mediaType={node?.mediaType}
              role={node ? fileRole(node, tree) : "page"}
              strokeWidth={1.75}
              className="size-3.5 shrink-0"
            />
          }
        />
        <span className="truncate">{riding?.nodeId === nodeId && riding.detail ? `${name} › ${riding.detail}` : name}</span>
        <button
          type="button"
          aria-label={`Remove ${name}`}
          className="flex size-4 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
          onClick={() => {
            if (riding?.nodeId === nodeId) setDismissed(nodeId);
            setPicked((previous) => previous.filter((id) => id !== nodeId));
            textarea.current?.focus();
          }}
        >
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
        </button>
      </span>
    );
  });

  for (const upload of uploads) chips.push(<UploadChip key={upload.key} upload={upload} onRemove={() => {
    removeUpload(upload.key);
    textarea.current?.focus();
  }} />);

  const sendTip = dictating
    ? "Sends once your words are in"
    : uploading
      ? "Sends once the files are uploaded"
      : running
        ? heldForNext
          ? HELD_TIP
          : SEND_NOW_TIP
        : "Send";

  return (
    <div className="@container/composer flex min-w-0 flex-col gap-1.5">
      {/* The context row: the chat's focus and where its runs go. */}
      {(showsFocus || showsWhere) && !disabled ? (
        <div className="flex min-w-0 items-center gap-1 @min-[26rem]/composer:gap-2">
          {showsFocus && focus ? <FocusChip workspaceId={workspaceId} choice={focus} returnFocus={textarea} /> : null}
          <WhereChip where={where} open={whereMenuOpen} onOpenChange={onWhereMenuOpenChange} returnFocus={textarea} />
        </div>
      ) : null}
      <div
        {...dragProps}
        className={cn(
          "relative flex min-w-0 flex-col rounded-2xl border border-border bg-background shadow-[0_2px_12px_rgb(11_27_63/0.05)] focus-within:border-border-focus",
          dragging && "border-primary bg-primary/5",
        )}
      >
        {dragging ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-1.5 rounded-2xl text-sm font-medium text-primary"
          >
            <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.75} className="size-4" />
            Drop files to attach
          </div>
        ) : null}
        {mention ? (
          <MentionList
            listId={listId}
            matches={matches}
            query={mention.query}
            activeIndex={mentionIndex}
            loaded={tree.loaded}
            onPick={pick}
            folderOf={(entry) =>
              ancestorsOf(tree, entry.node.id)
                .map((ancestor) => ancestor.name)
                .join(" / ")
            }
          />
        ) : null}
        {chips.length > 0 ? <div className="flex flex-wrap gap-1.5 px-4 pt-3">{chips}</div> : null}
        {note ? (
          <p role="status" className="px-3 pt-1.5 text-xs text-muted-foreground">
            {note}
          </p>
        ) : null}
        {myFilesNote ? (
          <p role="note" className="flex items-center gap-1.5 px-3 pt-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={UserLock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
            {myFilesNote}
          </p>
        ) : null}
        {dictating ? (
          <p role="status" className="px-3 pt-1.5 text-xs text-muted-foreground">
            {dictation === "recording" ? "Listening. Click the mic again to stop, or press Esc to cancel." : "Turning your words into text"}
          </p>
        ) : null}
        <textarea
          ref={textarea}
          data-message-box
          aria-label="Message"
          rows={1}
          value={text}
          disabled={disabled}
          placeholder={disabled ? (disabledReason ?? placeholder) : placeholder}
          onChange={(event) => {
            setText(event.target.value);
            setCaret(event.target.selectionStart ?? event.target.value.length);
            if (mentionClosedAt !== null && !mentionAt(event.target.value, event.target.selectionStart ?? 0)) setMentionClosedAt(null);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onKeyUp={syncCaret}
          onClick={syncCaret}
          onSelect={syncCaret}
          onBlur={() => setMentionClosedAt(mention?.start ?? null)}
          onFocus={() => setMentionClosedAt(null)}
          // The @ list is a combobox popup: focus stays here, the highlighted file is the active descendant.
          {...comboboxFieldProps(listId, Boolean(mention), mentionIndex, matches.length)}
          className="max-h-[200px] min-h-[72px] resize-none bg-transparent px-4 pt-3 pb-2 text-sm leading-[22px] text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
        />
        <input ref={fileInput} type="file" multiple hidden tabIndex={-1} aria-hidden onChange={onPicked} />
        <div className="flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-1 px-2 pb-2 @min-[26rem]/composer:gap-x-1 @min-[26rem]/composer:px-3 @min-[26rem]/composer:pb-3">
          <div className="@container/model flex min-w-32 flex-1 items-center gap-0.5 @min-[26rem]/composer:gap-1">
            <AddMenu
              disabled={disabled}
              onUpload={openUpload}
              uploadOff={takesFiles ? null : "Files can't be added here"}
              onAddFiles={startMention}
              returnFocus={textarea}
            />
            <ToolsMenu access={access} myFiles={myFiles} disabled={disabled} returnFocus={textarea} />
            <ModelPicker {...picker} disabled={disabled} returnFocus={textarea} />
          </div>
          <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-0.5 @min-[26rem]/composer:gap-1">
            {mode && !disabled ? <ModeChip choice={mode} returnFocus={textarea} /> : null}
            {/* The mic (stream C's DictationControl): its words go in at the caret. */}
            <DictationControl onText={insertSpoken} disabled={disabled || sending} onStateChange={setDictation} />
            {running ? (
              <StopButton stopping={stopping} onStop={onStop} disabledReason={stopDisabledReason} blockedBy={stopBlockedBy} reasonId={stopReasonId} />
            ) : null}
            {/* While an agent works, ↵ steers it and this queues a follow-up (./steer-send.tsx). */}
            {running && !heldForNext ? <QueueButton disabled={!canSend} uploading={uploading} onQueue={() => void send("follow_up")} /> : null}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={running && !heldForNext ? "Send now" : "Send"}
                    aria-keyshortcuts="Enter"
                    variant={running ? "outline" : "default"}
                    disabled={!canSend}
                    onClick={() => void send()}
                    size="icon-lg"
                    className="rounded-full"
                  />
                }
              >
                <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={1.75} aria-hidden />
              </TooltipTrigger>
              <TooltipContent className="flex items-center gap-1.5">
                {sendTip}
                <Kbd keys="enter" />
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  );
}


/**
 * A pasted or dropped file in the composer: a thumbnail for an image, its upload's progress, and
 * ×. A failed one says why (its title, and to screen readers) and is left out of the message.
 */
export function UploadChip({ upload, onRemove }: { upload: ChatUpload; onRemove: () => void }) {
  const failed = upload.status === "failed";
  const percent = Math.round(upload.progress * 100);
  const state = failed ? (upload.error ?? "Not uploaded") : upload.status === "uploading" ? `Uploading, ${percent}%` : "Uploaded";
  return (
    <span
      data-upload={upload.status}
      title={`${upload.name} · ${sizeLabel(upload.size)}${failed ? ` · ${state}` : ""}`}
      className={cn(
        "relative flex h-[22px] max-w-60 items-center gap-1.5 overflow-hidden rounded-sm border bg-muted pr-1 pl-1 text-sm",
        failed ? "border-destructive/50 text-destructive" : "border-border text-foreground",
      )}
    >
      {upload.preview ? (
        <img src={upload.preview} alt="" className="size-4 shrink-0 rounded-[3px] object-cover" />
      ) : (
        <NodeIcon name={upload.name} mediaType={upload.type || null} role="file" strokeWidth={1.75} className="size-3.5 shrink-0" />
      )}
      <span className="truncate">{upload.name}</span>
      {upload.status === "uploading" ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{percent}%</span> : null}
      {failed ? <span className="shrink-0 text-xs">Failed</span> : null}
      <span className="sr-only">{state}</span>
      <button
        type="button"
        aria-label={`Remove ${upload.name}`}
        className="flex size-4 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
        onClick={onRemove}
      >
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
      </button>
      {upload.status === "uploading" ? (
        <span
          aria-hidden
          className="absolute bottom-0 left-0 h-0.5 bg-primary transition-[width]"
          style={{ width: `${Math.max(4, percent)}%` }}
        />
      ) : null}
    </span>
  );
}

/** The @ list: a listbox whose options the field points at (./combobox.ts). */
/**
 * Stop, beside Send while an agent runs (⌘.). For someone who may not stop the run (a member, on
 * someone else's run) it shows off, saying who can stop it; the final look waits for its board.
 */
export function StopButton({
  stopping,
  onStop,
  disabledReason,
  blockedBy,
  reasonId,
}: {
  stopping: boolean;
  onStop: () => void;
  disabledReason?: string | null;
  /** Who can stop it instead: the popover W31 shows on hover. */
  blockedBy?: StopBlock | null;
  reasonId: string;
}) {
  const platform = useKbdPlatform();
  const square = <span aria-hidden className="size-2.5 shrink-0 rounded-[2px] bg-current" data-icon="inline-start" />;
  if (!disabledReason) {
    return (
      <Button aria-label="Stop the agent" shortcut={STOP_SHORTCUT} loading={stopping} onClick={onStop} className="pl-2.25">
        {square}
      </Button>
    );
  }
  if (blockedBy) {
    // W31: Stop shows off, and hovering it (or focusing it) says who can stop the run. A disabled
    // button takes no pointer, so the hover goes to a plain wrapper; screen readers get the reason
    // as the button's description.
    return (
      <>
        <Popover>
          <PopoverTrigger openOnHover delay={150} nativeButton={false} render={<span className="inline-flex" />}>
            <Button aria-label="Stop the agent" disabled focusableWhenDisabled aria-describedby={reasonId} variant="secondary" className="pr-1.5 pl-2.25">
              <span aria-hidden className="size-2.5 shrink-0 rounded-[2px] bg-current" data-icon="inline-start" />
              <Kbd aria-hidden variant="quiet" size="sm">
                {formatShortcut(STOP_SHORTCUT, platform)}
              </Kbd>
            </Button>
          </PopoverTrigger>
          <PopoverContent side="top" align="end" className="w-68 gap-2.5 p-3">
            <span className="text-sm font-semibold text-foreground">You can't stop {blockedBy.owner}'s run</span>
            <div className="flex flex-col gap-1.5">
              {blockedBy.people.map((person) => (
                <span key={person.name} className="flex items-center gap-2 text-xs">
                  <Avatar size="2xs" className="size-4.5" aria-hidden>
                    <AvatarFallback className="text-[8px] leading-2.5">{initials(person.name)}</AvatarFallback>
                  </Avatar>
                  <span className="text-foreground">{person.name}</span>
                  <span className="text-muted-foreground">{person.does}</span>
                </span>
              ))}
              <span className="flex items-center gap-2 text-xs">
                <span className="flex size-4.5 shrink-0 items-center justify-center">
                  <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
                </span>
                <span className="text-foreground">Owners and admins</span>
              </span>
            </div>
            <span className="h-px shrink-0 bg-border" />
            <span className="text-xs text-muted-foreground">Your message sends when the run ends.</span>
          </PopoverContent>
        </Popover>
        <span id={reasonId} className="sr-only">
          {disabledReason}
        </span>
      </>
    );
  }
  // A disabled button takes no pointer, so the hover goes to a plain wrapper; keyboard and screen
  // reader users get the reason as the button's description.
  return (
    <>
      <Tooltip>
        <TooltipTrigger render={<span className="inline-flex" />}>
          <Button aria-label="Stop the agent" disabled focusableWhenDisabled aria-describedby={reasonId} className="pl-2.25">
            {square}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{disabledReason}</TooltipContent>
      </Tooltip>
      <span id={reasonId} className="sr-only">
        {disabledReason}
      </span>
    </>
  );
}

export function MentionList({
  listId,
  matches,
  query,
  activeIndex,
  loaded,
  onPick,
  folderOf,
}: {
  listId: string;
  matches: readonly FileEntry[];
  query: string;
  activeIndex: number;
  loaded: boolean;
  onPick: (entry: FileEntry) => void;
  folderOf: (entry: FileEntry) => string;
}) {
  // Keep the highlighted file in view as ↑ and ↓ move through a long list.
  useEffect(() => {
    document.getElementById(comboboxOptionId(listId, activeIndex))?.scrollIntoView({ block: "nearest" });
  }, [listId, activeIndex]);
  return (
    <div
      id={listId}
      role="listbox"
      aria-label="Files"
      className="absolute right-0 bottom-full left-0 z-20 mb-1 flex max-h-72 flex-col overflow-y-auto rounded-lg border border-foreground/10 bg-popover p-1 text-popover-foreground shadow-popover"
    >
      <div className="px-1.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">Add a file</div>
      {matches.length === 0 ? (
        <div className="px-1.5 py-1.5 text-sm text-muted-foreground">
          {!loaded ? "Loading files" : query ? `No files match “${query}”` : "No files yet"}
        </div>
      ) : (
        matches.map((entry, index) => {
          const name = displayNameAt(entry.node.name, entry.path);
          const ranges = query ? (rankByMatch([entry], query, () => name)[0]?.match.ranges ?? []) : [];
          return (
            <div
              key={entry.node.id}
              id={comboboxOptionId(listId, index)}
              role="option"
              aria-selected={index === activeIndex}
              // Keep focus in the field: the list is only a helper for it.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick(entry)}
              className={cn(
                "flex h-7 shrink-0 cursor-default items-center gap-2 rounded-sm px-1.5 text-left text-sm text-foreground",
                index === activeIndex ? "bg-accent" : "hover:bg-accent",
              )}
            >
              <NodeIcon
                name={entry.node.name}
                mediaType={entry.node.mediaType}
                role={fileRoleAt(entry.node.name, entry.path)}
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 truncate">
                <CommandHighlight text={name} ranges={ranges} />
              </span>
              <span className="ml-auto min-w-0 shrink truncate pl-3 text-xs text-muted-foreground">{folderOf(entry)}</span>
            </div>
          );
        })
      )}
    </div>
  );
}
