import { useId, type ComponentProps, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Cancel01Icon, Clock01Icon, HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/*
 * What the editors of a routine are made of: a card for each thing that starts it and each folder it works
 * for, lines of controls in it, and what's wrong said in red under what it is about.
 */

/** What's wrong, in the place it is about. */
export function Problem({ children, className }: { children?: ReactNode; className?: string }) {
  return children ? (
    <p role="alert" className={cn("text-xs text-destructive", className)}>
      {children}
    </p>
  ) : null;
}

/**
 * One thing being edited: what it is and what it says now, then its controls, and what's wrong with it.
 * The lines in it ask for the container `editor`, so it works in a page of any width.
 */
export function EditorCard({
  icon,
  title,
  words,
  actions,
  problem,
  isWrong = Boolean(problem),
  children,
}: {
  icon: ReactNode;
  title: string;
  /** What it says now: "Mondays, 8:38 AM Central". */
  words?: ReactNode;
  /** At the right of its head: what takes it away. */
  actions?: ReactNode;
  problem?: string | null;
  /** Something in it is wrong and says so itself. */
  isWrong?: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("@container/editor flex min-w-0 flex-col rounded-xl border bg-card", isWrong ? "border-destructive/50" : "border-line-raised")}>
      <div className="flex min-h-11 min-w-0 items-start gap-2.5 py-1.5 pr-2 pl-3.5">
        <span className="flex h-8 w-4 shrink-0 items-center justify-center text-muted-foreground">{icon}</span>
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 py-1.5 text-sm">
          <h3 id={id} className="font-medium text-foreground">
            {title}
          </h3>
          {words ? <span className="min-w-0 wrap-anywhere text-muted-foreground">{words}</span> : null}
        </div>
        {actions ? <span className="flex h-8 shrink-0 items-center gap-0.5">{actions}</span> : null}
      </div>
      {children ? <div className="flex min-w-0 flex-col gap-2 border-t border-line-subtle px-3.5 py-3">{children}</div> : null}
      <Problem className="border-t border-destructive/20 px-3.5 py-2">{problem}</Problem>
    </section>
  );
}

/** The icon of a thing that starts a routine, as its card shows it. */
export const cardIcon = (icon: IconSvgElement) => <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-4" />;

/** One line of a card: what it is about, then its controls, which go on under each other where there is no room. */
export function EditorLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <span className="flex min-h-7 w-12 shrink-0 items-center text-sm text-muted-foreground">{label}</span>
      <div className="flex min-h-7 min-w-0 flex-1 flex-wrap items-start gap-1.5 text-sm">{children}</div>
    </div>
  );
}

/** Words between the controls of a line: "at", "past". */
export function LineWords({ className, ...props }: ComponentProps<"span">) {
  return <span className={cn("flex min-h-7 items-center text-muted-foreground", className)} {...props} />;
}

/** The small × that takes something out of a list. */
export function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label={label} onClick={onClick} className="text-muted-foreground" />}>
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
      </TooltipTrigger>
      <TooltipContent>Remove</TooltipContent>
    </Tooltip>
  );
}

/** What is chosen, as a gray button in a line of words, and a menu with the rest. */
export function ChoiceMenu<T extends string>({
  label,
  value,
  items,
  onPick,
  icon,
  disabled,
}: {
  /** What is being picked, for screen readers: "How many hours". */
  label: string;
  value: T;
  items: readonly { value: T; label: string }[];
  onPick: (value: T) => void;
  icon?: ReactNode;
  disabled?: boolean;
}) {
  const chosen = items.find((item) => item.value === value)?.label ?? value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={
          <ChoiceButton icon={icon} aria-label={`${label}: ${chosen}`}>
            {chosen}
          </ChoiceButton>
        }
      />
      <DropdownMenuContent align="start" className="w-auto min-w-40">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onPick(next as T)}>
          {items.map((item) => (
            <DropdownMenuRadioItem key={item.value} value={item.value} closeOnClick>
              {item.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The same for some of several: it stays open while they are picked. */
export function CheckMenu<T extends string>({
  label,
  words,
  items,
  onToggle,
  none,
}: {
  label: string;
  /** What is picked, in the words of the sentence it stands in: "added or changed". */
  words: string;
  items: readonly { value: T; label: string; checked: boolean }[];
  onToggle: (value: T) => void;
  /** Takes them all out, while some are picked: "Any status". */
  none?: { label: string; onPick: () => void };
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<ChoiceButton aria-label={`${label}: ${words}`}>{words}</ChoiceButton>} />
      <DropdownMenuContent align="start" className="w-auto min-w-44">
        <DropdownMenuGroup>
          {items.map((item) => (
            <DropdownMenuCheckboxItem key={item.value} checked={item.checked} closeOnClick={false} onCheckedChange={() => onToggle(item.value)}>
              {item.label}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
        {none && items.some(({ checked }) => checked) ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem inset onClick={none.onPick}>
              {none.label}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A time of day, `HH:MM`. */
export function TimeField({ label = "Time", value, onChange }: { label?: string; value: string; onChange: (value: string) => void }) {
  return (
    <InputGroup className="w-30">
      <InputGroupAddon>
        <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} className="size-3.5" />
      </InputGroupAddon>
      <InputGroupInput type="time" aria-label={label} value={value} step={300} onChange={(event) => onChange(event.target.value)} className="[&::-webkit-calendar-picker-indicator]:hidden" />
    </InputGroup>
  );
}
