import { useState, type ReactNode } from "react";
import { FieldError } from "@otterflo/ui/components/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { cn } from "@otterflo/ui/lib/utils";
import { budgetInputText, parseBudgetInput } from "./budgets";
import type { BudgetLevel } from "./usage";

/*
 * Small parts the spend pages share (W42, W43): a budget's 16px gauge, its bar, and the dollar
 * field that saves itself.
 */

/**
 * A budget's state as a 16px mark: a rounded square that fills from the bottom as the month's
 * spend grows (indigo, yellow from 80%), and a solid red square with a bar once it is spent.
 */
export function BudgetGauge({ percent, level, className }: { percent: number; level: BudgetLevel; className?: string }) {
  if (level === "spent") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className={cn("shrink-0", className)}>
        <rect x="1" y="1" width="14" height="14" rx="4.5" className="fill-destructive" />
        <path d="M5 8H11" fill="none" stroke="#FFFFFF" strokeWidth="1.75" strokeLinecap="round" />
      </svg>
    );
  }
  const tone = level === "warning" ? "warning" : "primary";
  // The fill's top edge, from 12.5 (empty) up to 3.5 (full).
  const top = 12.5 - 9 * Math.min(1, Math.max(0, percent / 100));
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className={cn("shrink-0", className)}>
      <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="4" fill="none" strokeWidth="1.5" className={tone === "warning" ? "stroke-warning" : "stroke-primary"} />
      {top < 12.4 ? (
        <path
          d={`M3.5 ${top.toFixed(2)}H12.5V10.25C12.5 11.49 11.49 12.5 10.25 12.5H5.75C4.51 12.5 3.5 11.49 3.5 10.25V${top.toFixed(2)}Z`}
          className={tone === "warning" ? "fill-warning" : "fill-primary"}
        />
      ) : null}
    </svg>
  );
}

/** The text colour that goes with a level: ink, yellow at 80%, red once spent. */
export function levelText(level: BudgetLevel): string {
  return level === "spent" ? "text-destructive" : level === "warning" ? "text-warning" : "text-muted-foreground";
}

/** The bar's fill colour for a level. */
export function levelFill(level: BudgetLevel): string {
  return level === "spent" ? "bg-destructive" : level === "warning" ? "bg-warning" : "bg-primary";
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
      className={cn("relative shrink-0 bg-accent", thick ? "h-2 rounded-[4px]" : "h-1.5 rounded-[3px]", className)}
    >
      <div className={cn("absolute inset-y-0 left-0", thick ? "rounded-[4px]" : "rounded-[3px]", levelFill(level))} style={{ width: `${percent}%` }} />
      {marker !== undefined && level !== "spent" ? (
        <div
          aria-hidden
          className={cn("absolute w-px", thick ? "-top-0.75 h-3.5 w-0.5 rounded-[1px] bg-warning" : "-top-0.5 h-2.5 bg-border-focus")}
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
  // A new value from outside (a refetch, another tab) replaces an untouched draft.
  if (shown !== saved && !saving) {
    setSaved(shown);
    if (draft === saved) setDraft(shown);
  }

  async function commit() {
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
      setError(caught instanceof Error ? caught.message : "Couldn't save. Try again.");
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
            setDraft(event.target.value);
            if (error) setError(null);
          }}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commit();
            } else if (event.key === "Escape" && (draft !== shown || error)) {
              event.preventDefault();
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
