import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, ArrowUp02Icon, Cancel01Icon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/*
 * The ask box (3QSS-0, 3SGX-0): three quarters of the page wide (`HERO_WIDTH`), what the person wants done, in a scope: the whole
 * workspace ("All of Acme Studio") or a teamspace (its square and name, and what its agents can
 * use). ↵ sends, ⇧↵ makes a new line; + attaches files. Sending starts a chat (./use-ask.ts).
 */

/**
 * The hero's width (the founder, 2026-12-08: "This search should take 3/4 of the screen"): 75% of
 * the page's pane, at most 1280; in a pane under 720, the whole width inside the page's padding.
 * It measures the hero (./hero.tsx), a container as wide as the pane. The ask box, its suggestions
 * and "Or start a" share it.
 */
export const HERO_WIDTH = "w-[calc(100cqw-4rem)] max-w-[1280px] @min-[720px]:w-[75cqw]";

/** A thing the ask box can ask in, for its chip and its menu. */
export interface AskScopeOption {
  /** `workspace`, or a team's id. */
  id: string;
  label: string;
  mark?: ReactNode;
}

/** The agent's mark: a four-point sparkle in the primary color. */
export function Sparkle({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-3.5 shrink-0", className)}>
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

export function AskBox({
  value,
  onChange,
  onSubmit,
  placeholder,
  scope,
  scopes,
  onScope,
  canUse,
  files,
  onAttach,
  onRemoveFile,
  focusKey,
  sending,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  placeholder: string;
  scope: AskScopeOption;
  /** Other places to ask in; without them the chip is fixed. */
  scopes?: readonly AskScopeOption[];
  onScope?: (id: string) => void;
  /** "Can use HubSpot, Gmail and Google Analytics". */
  canUse?: string | null;
  /** Files attached so far. */
  files?: ReadonlyArray<{ id: string; name: string }>;
  /** Attaches files the person picked; leave out to hide +. */
  onAttach?: (files: File[]) => void;
  onRemoveFile?: (id: string) => void;
  /** A new value focuses the field (`?ask=1`, a suggestion picked). */
  focusKey?: number | string | null;
  sending?: boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (focusKey === null || focusKey === undefined) return;
    const element = field.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [focusKey]);

  const canSend = value.trim().length > 0 && !sending;
  const chip = (
    <span className="flex h-7 items-center gap-1.5 rounded-md bg-muted px-2.5 text-[13px] leading-[18px] font-medium text-foreground">
      {scope.mark}
      <span className="max-w-[240px] truncate">{scope.label}</span>
    </span>
  );

  return (
    <div
      className={cn(
        HERO_WIDTH,
        "flex flex-col gap-6 rounded-[20px] border bg-background pt-5 pr-4 pb-4 pl-6 shadow-[0_1px_2px_rgb(11_27_63/0.04),0_4px_16px_rgb(11_27_63/0.05)] transition-colors",
        focused ? "border-border-focus" : "border-border",
      )}
    >
      <Textarea
        ref={field}
        aria-label={placeholder}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (canSend) onSubmit();
          }
        }}
        rows={2}
        className="max-h-[240px] min-h-14 resize-none rounded-none border-none bg-transparent p-0 text-[18px] leading-7 shadow-none focus-visible:border-none dark:bg-transparent"
      />
      {files && files.length > 0 ? (
        <ul aria-label="Attached files" className="-mt-3 flex flex-wrap gap-1.5">
          {files.map((file) => (
            <li key={file.id} className="flex h-6 items-center gap-1 rounded-md border border-border pr-1 pl-2 text-xs text-foreground">
              <span className="max-w-[200px] truncate">{file.name}</span>
              {onRemoveFile ? (
                <button type="button" aria-label={`Remove ${file.name}`} onClick={() => onRemoveFile(file.id)} className="flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground">
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-center gap-2">
        {onAttach ? (
          <>
            <Tooltip>
              <TooltipTrigger render={<Button type="button" variant="outline" size="icon" aria-label="Attach files" onClick={() => picker.current?.click()} />}>
                <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} />
              </TooltipTrigger>
              <TooltipContent>Attach files</TooltipContent>
            </Tooltip>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                const picked = [...(event.target.files ?? [])];
                event.target.value = "";
                if (picked.length) onAttach(picked);
              }}
            />
          </>
        ) : null}
        {scopes && scopes.length > 0 && onScope ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<button type="button" aria-label={`Ask in ${scope.label}`} className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring" />}>{chip}</DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-60">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Ask in</DropdownMenuLabel>
                {scopes.map((option) => (
                  <DropdownMenuItem key={option.id} onClick={() => onScope(option.id)}>
                    {option.mark}
                    <span className="flex-1 truncate">{option.label}</span>
                    {option.id === scope.id ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} /> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          chip
        )}
        {canUse ? <span className="min-w-0 truncate text-xs text-muted-foreground">{canUse}</span> : null}
        <span className="flex-1" />
        <Button type="button" size="icon" aria-label="Send" disabled={!canSend} loading={sending} onClick={onSubmit} className="size-8 rounded-full">
          <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={2} />
        </Button>
      </div>
    </div>
  );
}
