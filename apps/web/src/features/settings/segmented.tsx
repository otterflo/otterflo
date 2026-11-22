import { useId } from "react";
import { cn } from "@otterflo/ui/lib/utils";

/**
 * A segmented choice (W23): one radio group drawn as a grey track with the chosen segment on
 * white. Native radios, so arrow keys move between segments. `md` is 28 high (run modes), `sm`
 * 24 (a tool's rule). The kit has segmented tabs, but these are settings, not views.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size = "md",
  disabled = false,
  className,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  /** Names the group for screen readers. */
  label: string;
  size?: "sm" | "md";
  disabled?: boolean;
  className?: string;
}) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={cn(
        "inline-flex w-fit shrink-0 items-center border border-border bg-muted p-0.5",
        size === "md" ? "h-7 rounded-md" : "h-6 rounded-sm",
        disabled && "opacity-60",
        className,
      )}
    >
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <label
            key={option.value}
            className={cn(
              "flex h-full cursor-default items-center border border-transparent text-xs whitespace-nowrap text-muted-foreground transition-colors select-none",
              size === "md" ? "rounded-sm px-2.5" : "rounded-[4px] px-[9px]",
              !disabled && "hover:text-foreground has-[:focus-visible]:border-border-focus has-[:focus-visible]:text-foreground",
              checked && "border-border bg-background font-medium text-foreground dark:bg-accent",
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={checked}
              disabled={disabled}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.label}
          </label>
        );
      })}
    </div>
  );
}
