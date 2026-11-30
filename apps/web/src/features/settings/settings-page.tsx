import { useState, type ComponentProps, type ReactNode } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { HugeiconsIcon, MoreHorizontalIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";

/**
 * A settings page (W09–W12): an 18px title with the page's one main action at the right, then
 * sections 32 apart, in a column 896 wide, centered. Shortcuts on the page's buttons work while
 * nothing else has focus.
 */
export function SettingsPage({
  title,
  description,
  action,
  children,
}: {
  title: string;
  /** A gray line under the title (W99). */
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <ShortcutScope page className="flex flex-1 flex-col items-center px-6 pt-8 pb-16">
      <div className="flex w-full max-w-[896px] min-w-0 flex-col gap-8">
        <header className="flex min-h-7 items-center justify-between gap-4">
          {description ? (
            <div className="flex min-w-0 flex-col gap-1">
              <h1 className="text-lg font-semibold tracking-[-0.01em]">{title}</h1>
              <p className="text-sm text-muted-foreground">{description}</p>
            </div>
          ) : (
            <h1 className="text-lg font-semibold tracking-[-0.01em]">{title}</h1>
          )}
          {action}
        </header>
        {children}
      </div>
    </ShortcutScope>
  );
}

/** A section: a 13px semibold heading, a gray count, then its content 8 below. */
export function SettingsSection({
  title,
  count,
  aside,
  inset = "sm",
  children,
  className,
}: {
  title: string;
  count?: number;
  /** Gray text after the heading. */
  aside?: ReactNode;
  /** `sm` lines the heading up with cards (4px in), `md` with table text (8px in). */
  inset?: "sm" | "md";
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={cn("flex min-w-0 flex-col gap-2", className)}>
      <div className={cn("flex items-baseline gap-2", inset === "md" ? "pl-2" : "pl-1")}>
        <h2 className="text-sm font-semibold">{title}</h2>
        {count !== undefined ? <span className="text-xs text-muted-foreground tabular-nums">{count}</span> : null}
        {aside ? <span className="min-w-0 truncate text-xs text-muted-foreground">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** A card of setting rows (W22's Defaults): radius 12, hairlines between rows. */
export function SettingsCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex flex-col rounded-xl border border-border", className)}>{children}</div>;
}

/**
 * One setting: its name (and a gray line under it) at the left, its 300-wide control at the
 * right, 48 high. An error under the control makes the row taller.
 */
export function SettingsRow({
  label,
  description,
  htmlFor,
  labelId,
  icon,
  height = 48,
  controlWidth = 300,
  error,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  /** The control's id, so the label points at it. */
  htmlFor?: string;
  /** For controls labeled with aria-labelledby. */
  labelId?: string;
  /** A 16px muted icon before the label (W27's sign-in rows). */
  icon?: IconSvgElement | ReactNode;
  /** 48 on W22 and W26; 52 on W27 and for W26's rows with a hint. */
  height?: 48 | 52;
  /** The control column: 300 for fields, `auto` for a button. */
  controlWidth?: 300 | "auto";
  error?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-3 border-b border-border px-3.5 py-1.5 last:border-b-0",
        height === 52 ? "min-h-[52px]" : "min-h-12",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {icon ? (
          isIconSvg(icon) ? (
            <HugeiconsIcon icon={icon} strokeWidth={1.6} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            icon
          )
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-px">
          <label id={labelId} htmlFor={htmlFor} className="text-sm text-foreground">
            {label}
          </label>
          {description ? <div className="text-xs text-muted-foreground">{description}</div> : null}
        </div>
      </div>
      <div className={cn("flex shrink-0 flex-col gap-1", controlWidth === 300 ? "w-[300px]" : "items-end")}>
        {children}
        {error}
      </div>
    </div>
  );
}

/** Hugeicons icons are arrays of [tag, attributes]; anything else is a node to draw as it is. */
function isIconSvg(icon: IconSvgElement | ReactNode): icon is IconSvgElement {
  return Array.isArray(icon) && Array.isArray(icon[0]);
}

/**
 * A text field that saves itself (W26, W27 have no Save button): when focus leaves it or on
 * Enter. Esc puts the saved value back. The error from the save, or from `validate`, shows
 * under it; a field that hasn't changed saves nothing.
 */
export function InlineTextField({
  id,
  value,
  onSave,
  validate,
  normalize = (draft) => draft.trim(),
  disabled = false,
  mono = false,
  maxLength,
  autoComplete = "off",
  label,
}: {
  id: string;
  value: string;
  onSave: (next: string) => Promise<unknown>;
  validate?: (next: string) => string | null;
  normalize?: (draft: string) => string;
  disabled?: boolean;
  mono?: boolean;
  maxLength?: number;
  autoComplete?: string;
  /** Names the field for screen readers when no <label> points at it. */
  label?: string;
}) {
  const [draft, setDraft] = useState(value);
  const [saved, setSaved] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // A new value from outside (another tab, a refetch) replaces an untouched draft.
  if (value !== saved && !saving) {
    setSaved(value);
    if (draft === saved) setDraft(value);
  }

  async function commit() {
    const next = normalize(draft);
    if (next === value) {
      setDraft(value);
      setError(null);
      return;
    }
    const problem = validate?.(next) ?? null;
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    try {
      await onSave(next);
      setDraft(next);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Input
        id={id}
        aria-label={label}
        value={draft}
        disabled={disabled}
        maxLength={maxLength}
        autoComplete={autoComplete}
        spellCheck={mono ? false : undefined}
        aria-invalid={error ? true : undefined}
        aria-busy={saving || undefined}
        onChange={(event) => {
          setDraft(event.target.value);
          if (error) setError(null);
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void commit();
          } else if (event.key === "Escape") {
            setDraft(value);
            setError(null);
          }
        }}
        className={cn(mono && "font-mono text-xs")}
      />
      <FieldError>{error}</FieldError>
    </>
  );
}

/** The kit's empty state: a dashed box, one line, at most one button. */
export function EmptyBox({
  icon,
  children,
  action,
  className,
}: {
  icon: IconSvgElement;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex h-[168px] flex-col items-center justify-center gap-3.5 rounded-xl border border-dashed border-border-focus/60 px-6 text-center",
        className,
      )}
    >
      <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden className="size-5 text-muted-foreground" />
      <p className="text-sm text-muted-foreground">{children}</p>
      {action}
    </div>
  );
}

/** A person's circle: initials on gray, or their picture. 28 in tables, 24 on the invite, 20 in chips. */
export function PersonAvatar({
  name,
  image,
  size = 28,
  className,
}: {
  name: string;
  image?: string | null;
  size?: 28 | 24 | 20;
  className?: string;
}) {
  return (
    <Avatar size={size === 20 ? "xs" : size === 24 ? "sm" : "default"} className={cn(size === 28 && "size-7", className)}>
      {image ? <AvatarImage src={image} alt="" /> : null}
      <AvatarFallback
        className={size === 28 ? "text-2xs leading-[14px]" : size === 24 ? "text-[10px] leading-3" : "text-[9px] leading-[10px]"}
      >
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  );
}

/** Skeleton rows in the shape of a list that is loading. */
export function SkeletonRows({ rows = 3, height = "h-12" }: { rows?: number; height?: string }) {
  return (
    <div aria-hidden className="flex flex-col">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={cn("flex items-center gap-3 border-b border-border pl-2", height)}>
          <Skeleton className="size-7 rounded-full" />
          <Skeleton className="h-2.5 w-40" />
          <span className="flex-1" />
          <Skeleton className="mr-4 h-2.5 w-16" />
        </div>
      ))}
    </div>
  );
}

/** A list that didn't load: what went wrong, and Try again. */
export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-border px-4 py-3">
      <p className="text-sm text-destructive">{error instanceof Error ? error.message : "This didn't load."}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** The ⋯ button at the end of a row: 24 square, a muted icon that turns ink on hover. */
export function RowMenuButton({ label, ...props }: { label: string } & ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} {...props}>
      <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
    </Button>
  );
}
