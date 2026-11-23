import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { CommandHighlight } from "@otterflo/ui/components/command";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, ArrowUp02Icon, Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { AgentEntry } from "@/lib/agents";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode, listFiles, type FileEntry } from "@/lib/tree/tree-state";
import { rankByMatch } from "@/shell/commands";
import type { ChatPanelFile } from "@/shell/slots";
import { FileIcon } from "@/features/files/file-icon";
import { AgentMenu } from "./agent-menu";
import { comboboxFieldProps, comboboxOptionId } from "./combobox";
import { composerKeyAction, STOP_SHORTCUT } from "./keys";
import { mentionAt, removeMention, type Mention } from "./mention";
import type { ModelChoice } from "./picker";

/*
 * The composer (W04, W05; board 05): files ride along as chips (the file in view, and any added
 * with @ or +), the text, then the agent menu and Send. ↵ sends and ⇧↵ adds a line. While an
 * agent runs, Send and Stop sit side by side: a message sent then waits for the run to end.
 */

/** At most this many files per message (contracts/product-api.md). */
const MAX_ATTACHMENTS = 20;
const MAX_MENTIONS = 8;

export interface ComposerSubmit {
  content: string;
  attachments: string[];
}

export function Composer({
  activeFile,
  agents,
  agent,
  onAgentChange,
  models,
  model,
  onModelChange,
  running,
  stopping,
  onStop,
  stopDisabledReason,
  onSend,
  placeholder,
  disabled,
  disabledReason,
  draftKey,
}: {
  activeFile: ChatPanelFile | null;
  agents: readonly AgentEntry[];
  agent: AgentEntry | null;
  onAgentChange: (agentId: string) => void;
  models: readonly ModelChoice[];
  model: ModelChoice | null;
  onModelChange: (key: string) => void;
  /** An agent is at work in this chat: Stop shows next to Send. */
  running: boolean;
  stopping: boolean;
  onStop: () => void;
  /**
   * This person may not stop the run (a member, someone else's run): Stop shows off, saying who
   * can stop it. The final look waits for its board.
   */
  stopDisabledReason?: string | null;
  /** Resolves once the message is taken (sent or queued); rejects to give the text back. */
  onSend: (message: ComposerSubmit) => Promise<void>;
  placeholder: string;
  /** No sending here, for example a chat shared to view. */
  disabled?: boolean;
  disabledReason?: string;
  /** A new key (another chat) starts an empty composer. */
  draftKey: string;
}) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [caret, setCaret] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionClosedAt, setMentionClosedAt] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const listId = `mentions-${useId().replace(/:/g, "")}`;
  const stopReasonId = `${listId}-stop`;
  const tree = useTreeState();

  // Another chat: a fresh composer.
  const [loadedKey, setLoadedKey] = useState(draftKey);
  if (loadedKey !== draftKey) {
    setLoadedKey(draftKey);
    setText("");
    setPicked([]);
    setDismissed(null);
  }

  const riding = activeFile && activeFile.nodeId !== dismissed ? activeFile : null;
  const attachments = useMemo(() => {
    const ids = [...(riding ? [riding.nodeId] : []), ...picked];
    return [...new Set(ids)].slice(0, MAX_ATTACHMENTS);
  }, [riding, picked]);

  const mention = useMemo<Mention | null>(() => {
    const found = mentionAt(text, caret);
    return found && found.start !== mentionClosedAt ? found : null;
  }, [text, caret, mentionClosedAt]);

  const matches = useMemo<FileEntry[]>(() => {
    if (!mention || !tree.loaded) return [];
    const all = listFiles(tree).filter((entry) => !attachments.includes(entry.node.id));
    if (!mention.query) return all.slice(0, MAX_MENTIONS);
    const byName = rankByMatch(all, mention.query, (entry) => entry.node.name, MAX_MENTIONS).map(({ item }) => item);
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

  // The field grows with its text, up to about ten lines.
  useLayoutEffect(() => {
    const element = textarea.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
  }, [text]);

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

  const send = async () => {
    const content = text.trim();
    if (!content || sending || disabled) return;
    const kept = { text, picked, dismissed };
    setSending(true);
    setText("");
    setPicked([]);
    try {
      // The file in view keeps riding along (W04, W05) until the person removes its chip.
      await onSend({ content, attachments });
    } catch {
      setText(kept.text);
      setPicked(kept.picked);
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const action = composerKeyAction(event.nativeEvent, { mentionOpen: Boolean(mention) });
    if (!action) return;
    event.preventDefault();
    switch (action) {
      case "send":
        void send();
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

  const canSend = text.trim() !== "" && !sending && !disabled;
  const chips: ReactNode[] = attachments.map((nodeId) => {
    const node = getNode(tree, nodeId);
    const name = node?.name ?? (riding?.nodeId === nodeId ? riding.name : "File");
    return (
      <span
        key={nodeId}
        className="flex h-[22px] max-w-60 items-center gap-1.5 rounded-sm border border-border bg-muted pr-1 pl-1.5 text-sm text-foreground"
      >
        <FileIcon name={name} mediaType={node?.mediaType} strokeWidth={1.75} className="size-3.5 shrink-0" />
        <span className="truncate">{name}</span>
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

  return (
    <div className="relative flex flex-col rounded-xl border border-border bg-background focus-within:border-border-focus">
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
      {chips.length > 0 ? <div className="flex flex-wrap gap-1.5 px-2.5 pt-2">{chips}</div> : null}
      <textarea
        ref={textarea}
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
        onKeyUp={syncCaret}
        onClick={syncCaret}
        onSelect={syncCaret}
        onBlur={() => setMentionClosedAt(mention?.start ?? null)}
        onFocus={() => setMentionClosedAt(null)}
        // The @ list is a combobox popup: focus stays here, the highlighted file is the active descendant.
        {...comboboxFieldProps(listId, Boolean(mention), mentionIndex, matches.length)}
        className="max-h-[200px] min-h-10 resize-none bg-transparent px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
      />
      <div className="flex items-center gap-1 px-1 pb-1">
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="ghost" size="icon" aria-label="Add files" disabled={disabled} onClick={startMention} />}
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
          </TooltipTrigger>
          <TooltipContent>Add files</TooltipContent>
        </Tooltip>
        <span className="flex-1" />
        <AgentMenu
          agents={agents}
          agent={agent}
          onAgentChange={onAgentChange}
          models={models}
          model={model}
          onModelChange={onModelChange}
          disabled={disabled}
        />
        {running ? <StopButton stopping={stopping} onStop={onStop} disabledReason={stopDisabledReason} reasonId={stopReasonId} /> : null}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                aria-label={running ? "Send when the agent finishes" : "Send"}
                aria-keyshortcuts="Enter"
                variant={running ? "outline" : "default"}
                disabled={!canSend}
                onClick={() => void send()}
                className="pl-2.25"
              />
            }
          >
            <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
            {/* ↵ belongs to the text field (it sends from there), so the chip is only a hint. */}
            <Kbd aria-hidden variant={running ? "quiet" : "inverse"} size="sm">
              ↵
            </Kbd>
          </TooltipTrigger>
          <TooltipContent>{running ? "Sends when the agent finishes" : "Send"}</TooltipContent>
        </Tooltip>
      </div>
    </div>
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
  reasonId,
}: {
  stopping: boolean;
  onStop: () => void;
  disabledReason?: string | null;
  reasonId: string;
}) {
  const square = <span aria-hidden className="size-2.5 shrink-0 rounded-[2px] bg-current" data-icon="inline-start" />;
  if (!disabledReason) {
    return (
      <Button aria-label="Stop the agent" shortcut={STOP_SHORTCUT} loading={stopping} onClick={onStop} className="pl-2.25">
        {square}
      </Button>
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
          const ranges = query ? (rankByMatch([entry], query, (item) => item.node.name)[0]?.match.ranges ?? []) : [];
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
              <FileIcon name={entry.node.name} mediaType={entry.node.mediaType} className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate">
                <CommandHighlight text={entry.node.name} ranges={ranges} />
              </span>
              <span className="ml-auto min-w-0 shrink truncate pl-3 text-xs text-muted-foreground">{folderOf(entry)}</span>
            </div>
          );
        })
      )}
    </div>
  );
}
