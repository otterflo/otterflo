import { useState, type ReactNode } from "react";
import { FieldError } from "@otterflo/ui/components/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { composing } from "@otterflo/ui/lib/composing";
import { cn } from "@otterflo/ui/lib/utils";
import { sayUnsaved, useSaveOnLeave } from "@/features/settings/save-on-leave";
import { budgetInputText, parseBudgetInput } from "./budgets";
import type { BudgetLevel } from "./usage";

/*
 * Small parts the spend pages share (W42, W43): a budget's 16px gauge, its bar, and the dollar
 * field that saves itself.
 */

/**
 * A budget's state as a 16px mark: a rounded square that fills from the bottom as the month's
 * spend grows, and a solid red square with a bar once it is spent.
 */
export function BudgetGauge({ percent, level, className }: { percent: number; level: BudgetLevel; className?: string }) {
  if (level === "spent") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className={cn("shrink-0", className)}>
        <rect x="1" y="1" width="14" height="14" rx="4.5" className="fill-destructive" />
        <path d="M5 8H11" fill="none" stroke="var(--background)" strokeWidth="1.75" strokeLinecap="round" />
      </svg>
    );
  }
  // The fill's top edge, from 12.5 (empty) up to 3.5 (full).
  const top = 12.5 - 9 * Math.min(1, Math.max(0, percent / 100));
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className={cn("shrink-0", className)}>
      <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="4" fill="none" strokeWidth="1.5" className="stroke-primary" />
      {top < 12.4 ? (
        <path
          d={`M3.5 ${top.toFixed(2)}H12.5V10.25C12.5 11.49 11.49 12.5 10.25 12.5H5.75C4.51 12.5 3.5 11.49 3.5 10.25V${top.toFixed(2)}Z`}
          className="fill-primary"
        />
      ) : null}
    </svg>
  );
}

/** The text color that goes with a level: quiet, ink from 80%, red once spent. Never amber, which waits for somebody. */
export function levelText(level: BudgetLevel): string {
  return level === "spent" ? "text-destructive" : level === "warning" ? "text-foreground" : "text-muted-foreground";
}

/** The bar's fill for a level: the main color until it is full, then red. */
export function levelFill(level: BudgetLevel): string {
  return level === "spent" ? "bg-destructive" : "bg-primary";
}

/**
 * A budget's bar: the month's spend over its limit, with an optional hairline at 80% (where
 * owners and admins are told).
 */
export function BudgetBar({
  fraction,
  level,
  marker,
  className,
  thick = false,
  label,
}: {
  fraction: number;
  level: BudgetLevel;
  /** Where to draw the 80% hairline, 0 to 1. */
  marker?: number;
  className?: string;
  /** 8 high (the workspace total) instead of 6. */
  thick?: boolean;
  label?: string;
}) {
  const percent = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn("relative shrink-0 bg-meter-track", thick ? "h-2 rounded-[4px]" : "h-1.5 rounded-[3px]", className)}
    >
      <div className={cn("absolute inset-y-0 left-0", thick ? "rounded-[4px]" : "rounded-[3px]", levelFill(level))} style={{ width: `${percent}%` }} />
      {marker !== undefined && level !== "spent" ? (
        <div
          aria-hidden
          className={cn("absolute w-px", thick ? "-top-0.75 h-3.5 w-0.5 rounded-[1px] bg-line-number" : "-top-0.5 h-2.5 bg-line-number")}
          style={{ left: `${Math.round(marker * 1000) / 10}%` }}
        />
      ) : null}
    </div>
  );
}

/**
 * A budget's dollar field ("$ 1,200 a month"): it saves when focus leaves it or on Enter; Esc
 * puts the saved value back. Empty takes the budget away (`onClear`); with nothing to clear it
 * just goes back. The problem with what was typed, or the save's error, shows under it.
 */
export function MoneyField({
  id,
  cents,
  onSave,
  onClear,
  label,
  suffix,
  placeholder = "No budget",
  className,
  disabled = false,
}: {
  id?: string;
  /** The saved limit; null: no budget yet. */
  cents: number | null;
  onSave: (cents: number) => Promise<unknown>;
  onClear?: () => Promise<unknown>;
  label: string;
  suffix?: ReactNode;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}) {
  const shown = budgetInputText(cents);
  const [draft, setDraft] = useState(shown);
  const [saved, setSaved] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { typed, there } = useSaveOnLeave(() => void commit());
  // A new value from outside (a refetch, another tab) replaces an untouched draft.
  if (shown !== saved && !saving) {
    setSaved(shown);
    if (draft === saved) setDraft(shown);
  }

  async function commit() {
    typed.current = false;
    const input = parseBudgetInput(draft);
    if (input.kind === "invalid") {
      setError(input.message);
      return;
    }
    if (input.kind === "clear") {
      if (cents === null || !onClear) {
        setDraft(shown);
        setError(null);
        return;
      }
    } else if (input.cents === cents) {
      setDraft(shown);
      setError(null);
      return;
    }
    setSaving(true);
    try {
      if (input.kind === "clear") await onClear!();
      else {
        await onSave(input.cents);
        setDraft(budgetInputText(input.cents));
      }
      setError(null);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Couldn't save. Try again.";
      if (there.current) setError(message);
      else sayUnsaved(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <InputGroup aria-busy={saving || undefined}>
        <InputGroupAddon>$</InputGroupAddon>
        <InputGroupInput
          id={id}
          aria-label={label}
          inputMode="decimal"
          autoComplete="off"
          value={draft}
          disabled={disabled}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          onChange={(event) => {
            typed.current = true;
            setDraft(event.target.value);
            if (error) setError(null);
          }}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (composing(event.nativeEvent)) return;
            if (event.key === "Enter") {
              event.preventDefault();
              void commit();
            } else if (event.key === "Escape" && (draft !== shown || error)) {
              event.preventDefault();
              typed.current = false;
              setDraft(shown);
              setError(null);
            }
          }}
          className="tabular-nums"
        />
        {suffix ? (
          <InputGroupAddon align="end" className="text-xs">
            {suffix}
          </InputGroupAddon>
        ) : null}
      </InputGroup>
      <FieldError>{error}</FieldError>
    </div>
  );
}
