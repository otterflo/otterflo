import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";

/*
 * The changes screens' segmented switch (boards G1 and G2: This turn / Whole branch / Commits,
 * Unified / Split): a gray track with 2px around 24px segments, the chosen one white with a soft
 * shadow. Every label keeps its weight; only the color and the fill change.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  size = "md",
  className,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: ReactNode; disabled?: boolean }>;
  onChange: (value: T) => void;
  /** `md`: 13px labels, 10px sides (a scope); `sm`: 12px, 8px sides (Unified / Split). */
  size?: "sm" | "md";
  className?: string;
}) {
  const enabled = options.filter((option) => !option.disabled);
  const move = (event: KeyboardEvent, step: number) => {
    event.preventDefault();
    const at = enabled.findIndex((option) => option.value === value);
    const next = enabled[(at + step + enabled.length) % enabled.length];
    if (next) onChange(next.value);
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn("flex shrink-0 items-center gap-0.5 rounded-[8px] bg-accent p-0.5", className)}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") move(event, 1);
        if (event.key === "ArrowLeft") move(event, -1);
      }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex h-6 items-center gap-1.5 rounded-[6px] font-medium whitespace-nowrap transition-colors outline-none disabled:opacity-50",
              size === "md" ? "px-2.5 text-xs" : "px-2 text-[12px] leading-4",
              selected
                ? "bg-background text-foreground shadow-[0_1px_2px_#0B1B3F14] dark:bg-card"
                : "text-muted-foreground hover:text-foreground focus-visible:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
