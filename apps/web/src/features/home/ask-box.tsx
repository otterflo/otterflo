import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, ArrowDown01Icon, ArrowUp02Icon, Cancel01Icon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { FileIcon } from "@/features/files/file-icon";

/*
 * The ask box (3QSS-0, 3SGX-0): 840 wide, what the person wants done, in a scope: the whole
 * workspace ("All of Acme Studio") or a team folder (its icon and name, and what its agents can
 * use). ↵ sends, ⇧↵ makes a new line; + attaches files. Sending starts a chat (./use-ask.ts).
 */

/** A thing the ask box can ask in, for its chip and its menu. */
export interface AskScopeOption {
  /** `workspace`, or a team's id. */
  id: string;
  label: string;
  mark?: ReactNode;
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

  useEffect(() => {
    if (focusKey === null || focusKey === undefined) return;
    const element = field.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [focusKey]);

  const canSend = value.trim().length > 0 && !sending;
  const canPick = scopes !== undefined && scopes.length > 0 && onScope !== undefined;
  const chip = (
    <span className="flex h-7 min-w-0 items-center gap-1.5 rounded-md bg-muted px-2 text-xs font-medium text-foreground">
      {scope.mark}
      <span className="max-w-[240px] truncate">{scope.label}</span>
      {canPick ? <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : null}
    </span>
  );

  return (
    <div className="flex w-full max-w-[840px] flex-col gap-4 rounded-2xl border border-border bg-background p-3 transition-colors focus-within:border-border-focus">
      <Textarea
        ref={field}
        aria-label={placeholder}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (canSend) onSubmit();
          }
        }}
        rows={2}
        className="max-h-[240px] min-h-14 rounded-none border-0 bg-transparent p-1 text-md leading-[26px]"
      />
      {files && files.length > 0 ? (
        <ul aria-label="Attached files" className="flex flex-wrap gap-1.5">
          {files.map((file) => (
            <li key={file.id} className="flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-md border border-border pr-1 pl-2 text-xs text-foreground">
              <FileIcon name={file.name} className="size-4 shrink-0" />
              <span className="max-w-[200px] truncate">{file.name}</span>
              {onRemoveFile ? (
                <button type="button" aria-label={`Remove ${file.name}`} onClick={() => onRemoveFile(file.id)} className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground">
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
              <TooltipTrigger render={<Button type="button" variant="ghost" size="icon-lg" aria-label="Attach files" onClick={() => picker.current?.click()} />}>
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
        {canPick ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<button type="button" aria-label={`Ask in ${scope.label}`} className="min-w-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring hover:[&>span]:bg-accent" />}>{chip}</DropdownMenuTrigger>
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
        <Button type="button" size="icon-lg" aria-label="Send" disabled={!canSend} loading={sending} onClick={onSubmit} className="rounded-full">
          <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={2} />
        </Button>
      </div>
    </div>
  );
}
