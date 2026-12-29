import type { BrandKit } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, HugeiconsIcon, Leaf01Icon, MinusSignIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useEffect, useState, type ReactNode } from "react";
import { colorLabel, colorVar, normalizeHex } from "./style-values";

/*
 * The inspector's controls (W105): 24px gray fields with a small label or icon, a color row with
 * its swatch and a "Brand" chip when the value is a kit variable, and section shells.
 */

export function Section({ title, aside, children, className }: { title: ReactNode; aside?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <section className={cn("flex flex-col gap-1.5 border-b border-border px-3 py-2.5", className)}>
      <div className="flex min-h-4 items-center gap-1.5">
        <h3 className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-semibold text-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function SectionButton({ label, icon = Add01Icon, onClick, disabled }: { label: string; icon?: IconSvgElement; onClick: () => void; disabled?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" className="-my-1 size-5.5" aria-label={label} onClick={onClick} disabled={disabled} />}>
        <HugeiconsIcon icon={icon} strokeWidth={1.5} className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export const RemoveIcon = MinusSignIcon;

/**
 * A number in a 24px field: Enter or leaving commits, ↑ and ↓ step by 1 (Shift by 10), Esc puts
 * it back. Empty or not a number commits nothing.
 */
export function NumberField({
  label,
  icon,
  value,
  suffix,
  onCommit,
  disabled,
  min,
  className,
}: {
  /** A letter (X, Y, W, H) or a short word. */
  label?: string;
  icon?: IconSvgElement;
  value: number | null;
  suffix?: ReactNode;
  onCommit: (value: number) => void;
  disabled?: boolean;
  min?: number;
  className?: string;
}) {
  const shown = value === null ? "" : String(Math.round(value * 100) / 100);
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(shown);
  }, [shown, focused]);

  const commit = (raw: string) => {
    const number = Number(raw.trim());
    if (raw.trim() === "" || !Number.isFinite(number)) {
      setText(shown);
      return;
    }
    const next = min !== undefined ? Math.max(min, number) : number;
    if (next !== value) onCommit(next);
  };

  return (
    <label
      className={cn(
        "flex h-6 min-w-0 flex-1 items-center gap-2 rounded-sm border border-transparent bg-muted px-2 focus-within:border-border-focus",
        disabled && "faded",
        className,
      )}
    >
      {icon ? (
        <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      ) : label ? (
        <span className="min-w-2.5 shrink-0 text-2xs text-muted-foreground">{label}</span>
      ) : null}
      <input
        aria-label={typeof label === "string" ? label : undefined}
        inputMode="decimal"
        disabled={disabled}
        value={text}
        onFocus={(event) => {
          setFocused(true);
          event.currentTarget.select();
        }}
        onBlur={(event) => {
          setFocused(false);
          commit(event.currentTarget.value);
        }}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            commit(event.currentTarget.value);
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            setText(shown);
            event.currentTarget.blur();
          } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            const step = (event.shiftKey ? 10 : 1) * (event.key === "ArrowUp" ? 1 : -1);
            const base = Number(event.currentTarget.value) || 0;
            const next = min !== undefined ? Math.max(min, base + step) : base + step;
            setText(String(next));
            onCommit(next);
          }
        }}
        className="h-full min-w-0 flex-1 bg-transparent text-xs text-foreground tabular-nums outline-none disabled:cursor-default"
      />
      {suffix}
    </label>
  );
}

/** "Brand": the value is one of the kit's variables. */
export function BrandChip({ children = "Brand" }: { children?: ReactNode }) {
  return (
    <span className="flex h-4 shrink-0 items-center gap-0.75 rounded-[4px] border border-border bg-background px-1.25 text-2xs font-medium text-muted-foreground">
      <HugeiconsIcon icon={Leaf01Icon} strokeWidth={2} aria-hidden className="size-2.5 text-success" />
      {children}
    </span>
  );
}

export function Swatch({ color, className }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("size-3.5 shrink-0 rounded-[4px] shadow-[inset_0_0_0_1px_rgb(14_15_18/0.1)] dark:shadow-[inset_0_0_0_1px_var(--border)]", className)}
      style={{ background: color }}
    />
  );
}

/**
 * A color as a row: swatch, the kit's name for it (or its hex), "Brand" when it is a variable,
 * and its opacity. Clicking opens the picker: the kit's colors first, then any hex.
 */
export function ColorRow({
  value,
  kit,
  onChange,
  disabled,
  label,
}: {
  value: string;
  kit: BrandKit | null;
  onChange: (value: string) => void;
  disabled?: boolean;
  label: string;
}) {
  const shown = colorLabel(value, kit);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        render={
          <button
            type="button"
            aria-label={`${label}: ${shown.label}`}
            className="flex h-6 w-full min-w-0 items-center gap-2 rounded-sm border border-transparent bg-muted pr-2 pl-1.25 text-left outline-none hover:border-border focus-visible:border-border-focus disabled:opacity-60"
          />
        }
      >
        <Swatch color={shown.swatch} />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{shown.label}</span>
        {shown.brand ? <BrandChip /> : null}
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{alphaOf(value)}%</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 gap-2 p-2">
        <ColorPicker
          value={value}
          kit={kit}
          onPick={(next) => {
            onChange(next);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function alphaOf(value: string): number {
  const text = value.trim().toLowerCase();
  if (text === "transparent") return 0;
  const hex = /^#[0-9a-f]{6}([0-9a-f]{2})$/.exec(text);
  if (hex) return Math.round((parseInt(hex[1]!, 16) / 255) * 100);
  const rgba = /^rgba\([^)]*,\s*([\d.]+)\s*\)$/.exec(text);
  if (rgba) return Math.round(Number(rgba[1]) * 100);
  return 100;
}

export function ColorPicker({ value, kit, onPick }: { value: string; kit: BrandKit | null; onPick: (value: string) => void }) {
  const hex = normalizeHex(colorLabel(value, kit).swatch) ?? "";
  const [text, setText] = useState(hex);
  return (
    <div className="flex flex-col gap-2">
      {kit && kit.colors.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="text-2xs font-medium text-muted-foreground">{kit.name}</span>
          <div className="flex flex-wrap gap-1.5">
            {kit.colors.map((color) => (
              <Tooltip key={color.id}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={color.name}
                      onClick={() => onPick(colorVar(color))}
                      className={cn(
                        "size-5.5 rounded-sm shadow-[inset_0_0_0_1px_rgb(14_15_18/0.08)] outline-none dark:shadow-[inset_0_0_0_1px_var(--border)]",
                        value.includes(`--brand-color-${color.id}`) && "ring-[1.5px] ring-primary ring-offset-[1.5px] ring-offset-popover",
                      )}
                      style={{ background: color.value }}
                    />
                  }
                />
                <TooltipContent>{color.name}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        </div>
      ) : null}
      <div className="flex items-center gap-1.5">
        <input
          type="color"
          aria-label="Pick a color"
          value={/^#[0-9A-F]{6}$/.test(hex) ? hex.toLowerCase() : "#000000"}
          onChange={(event) => setText(event.target.value.toUpperCase())}
          onBlur={(event) => onPick(event.target.value.toUpperCase())}
          className="size-6 shrink-0 cursor-pointer rounded-sm border border-border bg-transparent p-0"
        />
        <input
          aria-label="Hex color"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              const next = normalizeHex(text.startsWith("#") ? text : `#${text}`);
              if (next) onPick(next);
            }
          }}
          spellCheck={false}
          className="h-6 min-w-0 flex-1 rounded-sm border border-input bg-field px-2 text-xs text-foreground uppercase outline-none focus-visible:border-border-focus"
        />
      </div>
    </div>
  );
}
