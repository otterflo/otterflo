import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@otterflo/ui/components/command";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Textarea } from "@otterflo/ui/components/textarea";
import { ArrowDown01Icon, Cancel01Icon, Undo02Icon } from "@otterflo/ui/lib/icons";
import { CUT_PART, showCutText } from "@otterflo/ui/lib/cut-text";
import { moveRovingFocus } from "@otterflo/ui/lib/roving";
import { cn } from "@otterflo/ui/lib/utils";
import { Part, useOnCardPage } from "@/features/chats/waiting-card";
import type { WriteCall } from "./use-write-card";
import { paragraphs, pieceLabel } from "./words";

/*
 * What the views of a write card are made of (email-view.tsx, post-view.tsx, fields-view.tsx). They
 * look the same in a chat and on a page of their own, where there is more room and every piece can be
 * pointed at.
 */

/** Which call of the card a piece is in, for a message about it. */
export interface CallPlace {
  id: string;
  label: string;
}

/** An address or a link keeps its end: the domain says who really gets it. */
export function AddressText({ address, className }: { address: string; className?: string }) {
  const at = address.lastIndexOf("@");
  if (at < 1) {
    return (
      <span data-cut="" dir="ltr" className={cn("min-w-0 truncate", className)}>
        {address}
      </span>
    );
  }
  return (
    <span data-cut="" dir="ltr" className={cn("flex min-w-0", className)}>
      <span {...CUT_PART} className="min-w-[2ch] truncate">
        {address.slice(0, at)}
      </span>
      <span className="max-w-[calc(100%-2ch)] shrink-0 truncate">{address.slice(at)}</span>
    </span>
  );
}

/** What people will read, letter for letter. */
export function Words({ text, place, name = "p" }: { text: string; place: CallPlace; /** Tells the texts of one call apart. */ name?: string }) {
  const page = useOnCardPage();
  const pieces = useMemo(() => paragraphs(text), [text]);
  // A line as high as its words, and the room between two paragraphs.
  const [line, room] = page ? [26, 14] : [20, 10];
  return (
    <div className={cn("min-w-0 text-foreground", page ? "text-base leading-[26px]" : "text-sm leading-5")}>
      {pieces.map((piece, n) => (
        // Each stands at the side it is read from. The paragraph has no `dir` of its own, or its words wouldn't count here.
        <div key={n} dir="auto" style={piece.gap ? { marginTop: (n ? room - (page ? 2 : 0) : 0) + (piece.gap - (n ? 1 : 0)) * line } : undefined}>
          <Part
            part={{ key: `${place.id}:${name}${n}`, kind: "passage", label: pieceLabel(pieces, n), text: piece.text, in: place }}
            className={cn(page && "-mx-2 w-fit max-w-[calc(100%+16px)] rounded-sm px-2 py-0.5 -my-0.5")}
          >
            <p className="wrap-anywhere whitespace-pre-wrap">{piece.text}</p>
          </Part>
        </div>
      ))}
    </div>
  );
}

/** The words while they are changed: the same type in the same place, so nothing moves but the frame that comes. */
export function WordsField({ label, value, reach, onChange }: { label: string; value: string; /** In a batch, which of its calls the change goes into. */ reach: string | null; onChange: (value: string) => void }) {
  const page = useOnCardPage();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Textarea
        autoFocus
        dir="auto"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn("min-h-28 bg-background", page ? "-mx-[11px] w-[calc(100%+22px)] py-2 text-base leading-[26px]" : "leading-5")}
      />
      {reach ? <p className="text-xs text-muted-foreground">{reach}</p> : null}
    </div>
  );
}

/** A name and what it says, for what has no place of its own. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  const page = useOnCardPage();
  return (
    <div className={cn("flex min-w-0 items-baseline gap-3 text-sm", !page && "gap-2 text-xs")}>
      <span className={cn("shrink-0 text-muted-foreground", page ? "w-24" : "w-14 wrap-anywhere")}>{label}</span>
      <div className="min-w-0 flex-1 text-foreground">{children}</div>
    </div>
  );
}

export const Said = ({ children }: { children: string }) => (
  <p dir="auto" className="text-sm wrap-anywhere whitespace-pre-wrap">
    {children}
  </p>
);

/** Everyone in a field of an email, each whole. × takes one out before it goes, and "Put back" returns them. */
export function People({ label, addresses, call, editable }: { label: string; addresses: readonly string[]; call: WriteCall; editable: boolean }) {
  const out = new Set(call.out.map((address) => address.toLowerCase()));
  if (!addresses.length) return null;
  return (
    <Row label={label}>
      <ul aria-label={label} className="flex min-w-0 flex-wrap gap-1.5">
        {addresses.map((address) => {
          const gone = out.has(address.toLowerCase());
          const takeOut = editable && !gone ? call.takeOut(address) : undefined;
          return (
            <li key={address} className={cn("group/person flex min-h-6 min-w-0 items-center gap-1 rounded-[7px] bg-chip px-2 text-xs", gone ? "text-muted-foreground" : "text-foreground")}>
              <span dir="ltr" className={cn("min-w-0 break-all", gone && "line-through")}>
                {address}
              </span>
              {gone ? (
                <SmallButton label={`Put ${address} back`} icon={Undo02Icon} onClick={() => call.putBack(address)} className="-mr-1" />
              ) : takeOut ? (
                <SmallButton label={`Take ${address} out`} icon={Cancel01Icon} onClick={takeOut} className="-mr-1" />
              ) : null}
            </li>
          );
        })}
      </ul>
    </Row>
  );
}

function SmallButton({ label, icon, onClick, className, tabIndex }: { label: string; icon: typeof Cancel01Icon; onClick: () => void; className?: string; tabIndex?: number }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      tabIndex={tabIndex}
      onClick={onClick}
      className={cn("flex size-4 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:bg-foreground/8 focus-visible:text-foreground", className)}
    >
      <IconSlot icon={icon} size={12} />
    </button>
  );
}

/** Tabs a batch shows before the rest go in a list. */
const TABS = 6;

/**
 * A batch, one tab for each call: whom it goes to. ← and → go through them, and ⌫ or × takes one out
 * before it goes. The first six, then a list to search in.
 */
export function CallTabs({ label, calls, at, onOpen, editable, panelId }: { label: string; calls: readonly WriteCall[]; at: number; onOpen: (at: number) => void; editable: boolean; panelId: string }) {
  const page = useOnCardPage();
  const list = useRef<HTMLDivElement>(null);
  const first = calls.length > TABS + 1 ? calls.slice(0, TABS) : calls;
  // The open one is always there, wherever it was picked.
  const shown = first.map((_, n) => n).concat(at >= first.length ? [at] : []);
  const rest = calls.length - shown.length;
  const open = calls[at]!;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Backspace" || event.key === "Delete") {
      const takeOut = editable && !event.metaKey && !event.ctrlKey && !event.altKey && open.change !== "out" ? open.takeOut() : undefined;
      if (!takeOut || !(event.target as Element).matches("[role=tab]")) return;
      event.preventDefault();
      takeOut();
      return;
    }
    if (moveRovingFocus(event.currentTarget, "[role=tab]", event, { orientation: "horizontal" })) event.preventDefault();
  };
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <div ref={list} role="tablist" aria-label={label} onKeyDown={onKeyDown} className="contents">
        {shown.map((n) => {
          const call = calls[n]!;
          const takeOut = editable && call.change !== "out" ? call.takeOut() : undefined;
          const chosen = n === at;
          return (
            // Whole, on a second row when they need one: who gets it is what there is to check.
            <div key={n} role="presentation" className="group/tab relative flex max-w-full min-w-0">
              <button
                type="button"
                role="tab"
                aria-selected={chosen}
                aria-controls={panelId}
                tabIndex={chosen ? 0 : -1}
                onClick={() => onOpen(n)}
                onFocus={(event) => {
                  // The arrow keys open what they come to.
                  if (!chosen && event.target.matches(":focus-visible")) onOpen(n);
                }}
                onPointerEnter={showCutText}
                className={cn(
                  "flex min-w-0 items-center gap-1.5 rounded-md font-medium outline-none",
                  page ? "h-[30px] px-3 text-sm" : "h-6 px-2 text-xs",
                  chosen ? "bg-chip text-foreground focus-visible:ring-2 focus-visible:ring-ring" : "text-muted-foreground hover:bg-chip/60 hover:text-foreground focus-visible:text-foreground",
                )}
              >
                <AddressText address={call.label} className={cn(call.change === "out" && "line-through")} />
                {call.change ? <span className="shrink-0 font-normal text-muted-foreground">{call.change === "out" ? "taken out" : "edited"}</span> : null}
              </button>
              {takeOut ? (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={`Take ${call.label} out`}
                  title={`Take ${call.label} out`}
                  onClick={takeOut}
                  className={cn(
                    "absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full border border-line-raised bg-card text-muted-foreground opacity-0 outline-none group-focus-within/tab:opacity-100 group-hover/tab:opacity-100 hover:text-foreground",
                    // A finger has no hover: only the open one shows it, and what doesn't show takes no tap.
                    chosen ? "pointer-coarse:opacity-100 pointer-coarse:after:absolute pointer-coarse:after:-inset-3" : "pointer-coarse:pointer-events-none",
                  )}
                >
                  <IconSlot icon={Cancel01Icon} size={9} />
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      {rest > 0 ? <MoreCalls label={label} calls={calls} rest={rest} onOpen={onOpen} /> : null}
    </div>
  );
}

/** The whole batch, to look somebody up in. */
function MoreCalls({ label, calls, rest, onOpen }: { label: string; calls: readonly WriteCall[]; rest: number; onOpen: (at: number) => void }) {
  const page = useOnCardPage();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const found = calls.flatMap((call, n) => (call.label.toLowerCase().includes(words) ? [{ call, n }] : []));
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery("");
      }}
    >
      <PopoverTrigger render={<Button variant="ghost" size={page ? "default" : "sm"} className="min-h-0! rounded-md! px-2! font-medium text-muted-foreground" />}>
        {rest} more
        <IconSlot icon={ArrowDown01Icon} size={14} />
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={label} className="h-80 w-80 overflow-hidden p-0">
        <Command resetKey={words}>
          <CommandInput autoFocus aria-label="Find one" placeholder="Find one" value={query} onChange={(event) => setQuery(event.target.value)} />
          <CommandList aria-label={label}>
            {found.map(({ call, n }) => (
              <CommandItem
                key={n}
                value={String(n)}
                meta={call.change === "out" ? "Taken out" : call.change === "edited" ? "Edited" : undefined}
                onSelect={() => {
                  onOpen(n);
                  setOpen(false);
                }}
              >
                <AddressText address={call.label} className={cn(call.change === "out" && "line-through")} />
              </CommandItem>
            ))}
            {found.length ? null : <CommandEmpty>Nobody by that name</CommandEmpty>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
