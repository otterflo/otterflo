import type { ComponentProps, ReactNode } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { HugeiconsIcon, MoreHorizontalIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";

/**
 * A settings page (W09–W12): an 18px title with the page's one main action at the right, then
 * sections 32 apart, in a column 896 wide, centred. Shortcuts on the page's buttons work while
 * nothing else has focus.
 */
export function SettingsPage({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <ShortcutScope page className="flex flex-1 flex-col items-center px-6 pt-8 pb-16">
      <div className="flex w-full max-w-[896px] min-w-0 flex-col gap-8">
        <header className="flex min-h-7 items-center justify-between gap-4">
          <h1 className="text-lg font-semibold tracking-[-0.01em]">{title}</h1>
          {action}
        </header>
        {children}
      </div>
    </ShortcutScope>
  );
}

/** A section: a 13px semibold heading, a grey count, then its content 8 below. */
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
  /** Grey text after the heading. */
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
 * One setting: its name (and a grey line under it) at the left, its 300-wide control at the
 * right, 48 high. An error under the control makes the row taller.
 */
export function SettingsRow({
  label,
  description,
  htmlFor,
  labelId,
  error,
  children,
}: {
  label: string;
  description?: ReactNode;
  /** The control's id, so the label points at it. */
  htmlFor?: string;
  /** For controls labelled with aria-labelledby. */
  labelId?: string;
  error?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-12 shrink-0 items-center gap-3 border-b border-border px-3.5 py-1.5 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <label id={labelId} htmlFor={htmlFor} className="text-sm text-foreground">
          {label}
        </label>
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      </div>
      <div className="flex w-[300px] shrink-0 flex-col gap-1">
        {children}
        {error}
      </div>
    </div>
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

/** A person's circle: initials on grey, or their picture. 28 in tables, 24 on the invite, 20 in chips. */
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
