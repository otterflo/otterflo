import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { AgentAvatar } from "@otterflo/ui/components/agent-avatar";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Spinner } from "@otterflo/ui/components/spinner";
import { composing } from "@otterflo/ui/lib/composing";
import { cn } from "@otterflo/ui/lib/utils";
import { mentionAt, type Mention } from "@/features/chats/mention";
import { PersonMark } from "@/features/tasks/task-bits";
import { wordsAfter } from "@/lib/tab-words";
import { giveKeyboardBack } from "../canvas/keyboard";
import { encodeMentions, mentionCandidates, type MentionCandidate, type PickedMention } from "./mentions";
import { useMentionables } from "./people";

const MAX_BODY = 4_000;

/**
 * A comment's text field (W109): grows with its text, ↵ posts and ⇧↵ adds a line. "@" opens a
 * menu of agents and people; a picked one shows as "@Name" and posts as `<@agent:ID>` or
 * `<@user:ID>`. Esc closes the menu, then cancels.
 */
export function MentionField({
  placeholder,
  autoFocus,
  focusSignal,
  shortcutHint,
  disabled,
  onSubmit,
  onCancel,
  className,
}: {
  placeholder: string;
  autoFocus?: boolean;
  /** Focuses the field each time it changes (R in the panel). */
  focusSignal?: number;
  /** A key chip shown while the field is empty and not focused, such as "R". */
  shortcutHint?: string;
  disabled?: boolean;
  /** Answers whether it was posted: the field empties only then. */
  onSubmit: (body: string) => Promise<boolean> | boolean;
  onCancel?: () => void;
  className?: string;
}) {
  const { candidates } = useMentionables();
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<PickedMention[]>([]);
  const [mention, setMention] = useState<Mention | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [focused, setFocused] = useState(false);
  const [sending, setSending] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const listId = useId();

  const options = mention ? mentionCandidates(mention.query, candidates, 6) : [];
  const menuOpen = Boolean(mention) && options.length > 0;

  useEffect(() => {
    if (focusSignal) ref.current?.focus();
  }, [focusSignal]);

  // Grow with the text, up to about eight lines.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 152)}px`;
  }, [text]);

  const readMention = (value: string, caret: number) => {
    const next = mentionAt(value, caret);
    setMention(next);
    if (next?.query !== mention?.query) setHighlight(0);
  };

  function pick(candidate: MentionCandidate) {
    if (!mention) return;
    const before = text.slice(0, mention.start);
    const after = text.slice(mention.end);
    const insert = `@${candidate.name} `;
    const next = before + insert + after.replace(/^ /, "");
    setText(next);
    setPicked((list) => (list.some((item) => item.kind === candidate.kind && item.id === candidate.id) ? list : [...list, candidate]));
    setMention(null);
    const caret = before.length + insert.length;
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(caret, caret);
    });
  }

  async function submit() {
    const body = encodeMentions(text, picked).trim();
    if (!body || sending || disabled) return;
    setSending(true);
    try {
      if (await onSubmit(body)) {
        // Whoever was picked is still among them, for what was typed behind it meanwhile.
        setText((now) => wordsAfter(now, text));
        setMention(null);
      }
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (composing(event.nativeEvent)) return;
    if (menuOpen) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setHighlight((index) => (index + step + options.length) % options.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        pick(options[Math.min(highlight, options.length - 1)]!);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setMention(null);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (text) setText("");
      else onCancel?.();
      giveKeyboardBack(ref.current?.parentElement);
    }
  }

  return (
    <div className={cn("relative", className)}>
      <div
        className={cn(
          "flex min-h-7 items-start gap-1.5 rounded-md border border-input bg-field py-[5px] pr-1.5 pl-2 transition-colors",
          focused && "border-border-focus",
        )}
      >
        <textarea
          ref={ref}
          value={text}
          rows={1}
          autoFocus={autoFocus}
          disabled={disabled}
          // On its way: what is typed now would go with it.
          readOnly={sending}
          aria-busy={sending || undefined}
          maxLength={MAX_BODY}
          placeholder={placeholder}
          aria-label={placeholder}
          role="combobox"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? listId : undefined}
          aria-autocomplete="list"
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setMention(null);
          }}
          onChange={(event) => {
            setText(event.target.value);
            readMention(event.target.value, event.target.selectionStart);
          }}
          onSelect={(event) => readMention(event.currentTarget.value, event.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          className="min-h-4 flex-1 resize-none bg-transparent text-xs leading-4 text-foreground outline-none placeholder:text-muted-foreground read-only:text-muted-foreground"
        />
        {sending ? <Spinner variant="current" aria-label="Posting" className="mt-0.5 size-3 text-muted-foreground" /> : null}
        {shortcutHint && !text && !focused ? (
          <Kbd variant="quiet" size="sm" className="mt-px">
            {shortcutHint}
          </Kbd>
        ) : null}
      </div>
      {menuOpen ? (
        <div
          id={listId}
          role="listbox"
          className="absolute top-full right-0 left-0 z-50 mt-1 rounded-lg border border-line-raised bg-popover p-1 text-popover-foreground shadow-popover"
        >
          {options.map((option, index) => (
            <div
              key={`${option.kind}:${option.id}`}
              role="option"
              aria-selected={index === highlight}
              // Keep the field's focus: the pick happens on mouse down.
              onMouseDown={(event) => {
                event.preventDefault();
                pick(option);
              }}
              onMouseEnter={() => setHighlight(index)}
              className={cn("flex h-[30px] cursor-default items-center gap-2 rounded-sm px-1.5 text-sm", index === highlight && "bg-accent")}
            >
              {option.kind === "agent" ? <AgentAvatar agent={option} size={16} /> : <PersonMark name={option.name} />}
              <span className="min-w-0 flex-1 truncate">{option.name}</span>
              {option.kind === "agent" ? <span className="shrink-0 text-xs text-agent-foreground">Agent</span> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
