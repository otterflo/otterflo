import { createContext, useContext, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { PageTitle, SectionTitle } from "@otterflo/ui/components/page-title";
import { RadioCardIndicator } from "@otterflo/ui/components/radio-group";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Table } from "@otterflo/ui/components/table";
import { composing } from "@otterflo/ui/lib/composing";
import { ControlSizeContext } from "@otterflo/ui/lib/control-size";
import { CUT } from "@otterflo/ui/lib/cut-text";
import { HugeiconsIcon, MoreHorizontalIcon, SquareLock02Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";
import { sayUnsaved, useSaveOnLeave } from "./save-on-leave";

/**
 * A settings page: its title with the page's one main action at the right, then its sections 34 apart,
 * in a column in the middle. The title stands 52 under the window's top on every page. Shortcuts on the
 * page's buttons work while nothing else has focus.
 *
 * It scrolls in the box of ./settings-main.tsx, the container `page`: what depends on how much room there
 * is asks for that (`@max-[620px]/page:`), never for the window's width.
 */
export function SettingsPage({
  title,
  description,
  action,
  width = 896,
  children,
}: {
  title: string;
  /** A gray line under the title (W99). */
  description?: ReactNode;
  action?: ReactNode;
  /** The column. 760 for a page about one thing. */
  width?: 896 | 760;
  children?: ReactNode;
}) {
  return (
    <ShortcutScope page className="flex flex-1 flex-col items-center px-12 pt-[var(--page-top,52px)] pb-16 @max-[620px]/page:px-6">
      <div className={cn("flex w-full min-w-0 flex-col gap-[34px]", width === 760 ? "max-w-[760px]" : "max-w-[896px]")}>
        {/* 24 to the first section. An action beside the title or under it doesn't move it: with one, the title's line is 36 high and reaches 2 past it on both sides. */}
        <header className="-mb-2.5 flex min-w-0 flex-col gap-1.5">
          <PageTitle actions={action} className={cn(action && "-my-0.5 [&>:first-child]:py-0.5")}>
            {title}
          </PageTitle>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </header>
        {children}
      </div>
    </ShortcutScope>
  );
}

/** A section: its name with a quiet count or line beside it, then its content. */
export function SettingsSection({
  title,
  count,
  aside,
  action,
  children,
  className,
}: {
  title: string;
  count?: number;
  /** Gray text after the heading. */
  aside?: ReactNode;
  /** At the right of the heading: a link or a small button. */
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={cn("flex min-w-0 flex-col gap-3", className)}>
      <SectionTitle className="min-h-0 gap-y-2" note={aside} action={action}>
        {title}
        {/* With the name, so it stays there when the text after it goes to a line of its own. */}
        {count !== undefined ? <span className="ml-2.5 text-sm font-normal text-muted-foreground tabular-nums">{count}</span> : null}
      </SectionTitle>
      {children}
    </section>
  );
}

/** A card of setting rows (W22's Defaults): radius 12, one line around, hairlines between rows. */
export function SettingsCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div data-slot="settings-card" className={cn("flex min-w-0 flex-col rounded-xl border border-line-raised bg-card", className)}>
      {children}
    </div>
  );
}

/**
 * The top of a card about one thing: its mark, its name with a status, a quiet line under it. The
 * buttons stand beside them, and under them where there is no room.
 */
export function CardHead({
  mark,
  title,
  status,
  line,
  action,
  textWidth = 280,
}: {
  /** 32 to 40 square. The words start at the same place beside each. */
  mark?: ReactNode;
  title: ReactNode;
  /** A `Tag` or two. */
  status?: ReactNode;
  line?: ReactNode;
  /** One or two buttons, or a switch. */
  action?: ReactNode;
  /** The least the words keep beside the action: 160 beside a switch, which stays at the right then. */
  textWidth?: 160 | 280;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
      <div className={cn("flex min-w-0 items-center gap-3.5", textWidth === 280 ? "flex-[1_1_280px]" : "flex-[1_1_160px]")}>
        {mark ? <div className="flex min-w-10 shrink-0 justify-center">{mark}</div> : null}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="min-w-0 text-[15px] leading-[22px] font-semibold wrap-anywhere text-foreground">{title}</h2>
            {status}
          </div>
          {line ? <p className="text-xs text-muted-foreground">{line}</p> : null}
        </div>
      </div>
      {action ? <div className="flex min-w-0 flex-wrap items-center gap-2">{action}</div> : null}
    </div>
  );
}

/** The top of such a card while it loads. */
export function CardHeadSkeleton() {
  return (
    <SettingsCard>
      <div aria-hidden className="flex items-center gap-3.5 px-5 py-4">
        <Skeleton className="size-10 shrink-0 rounded-lg" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Skeleton className="h-3 w-40" />
          <Skeleton className="h-2.5 w-full max-w-72" />
        </div>
      </div>
    </SettingsCard>
  );
}

/** The end of a card, on a quiet ground: what else is true of it, with a button or two. `red` for what went wrong or can't be undone. */
export function CardStrip({
  icon,
  tone = "quiet",
  action,
  children,
  ...props
}: ComponentProps<"div"> & { icon?: IconSvgElement; tone?: "quiet" | "red"; action?: ReactNode }) {
  const red = tone === "red";
  return (
    <div
      className={cn(
        // Its line lies on that of a row above it.
        "-mt-px flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2 border-t px-5 py-2.5 last:rounded-b-[11px]",
        red ? "border-destructive/20 bg-destructive/5" : "border-border bg-muted",
      )}
      {...props}
    >
      {children ? (
        <div className="flex min-w-0 flex-[1_1_240px] items-start gap-2.5">
          {icon ? <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={cn("mt-px size-4 shrink-0", red ? "text-destructive" : "text-muted-foreground")} /> : null}
          <div className={cn("min-w-0 flex-1 text-xs", red ? "text-foreground" : "text-muted-foreground")}>{children}</div>
        </div>
      ) : null}
      {action ? <div className={cn("flex min-w-0 flex-wrap items-center gap-2", !children && "ml-auto")}>{action}</div> : null}
    </div>
  );
}

/**
 * A table in a card, with its text where a `SettingsRow` has it. In a page under 620px it keeps the
 * name, the control and the menu. Every other column hides itself there, in its head and its cells
 * (`@max-[620px]/page:hidden`), and what it says stands under the name in one `NarrowLine`. Where
 * there are many columns, some go under 760 already.
 */
export function SettingsTable({ className, ...props }: ComponentProps<typeof Table>) {
  return (
    <SettingsCard className="overflow-hidden">
      <Table
        className={cn(
          "table-fixed [&_:is(th,td)]:px-0 [&_:is(th,td)]:pr-3 [&_:is(th,td):first-child]:pl-5 [&_:is(th,td):last-child]:pr-4 [&_tbody_tr:last-child]:border-b-0 [&_th]:h-9 [&_th]:font-normal",
          className,
        )}
        {...props}
      />
    </SettingsCard>
  );
}

export function NarrowLine({ under = 620, className, ...props }: ComponentProps<"span"> & { under?: 620 | 760 }) {
  return (
    <span
      {...CUT}
      className={cn("hidden truncate text-xs text-muted-foreground", under === 620 ? "@max-[620px]/page:block" : "@max-[760px]/page:block", className)}
      {...props}
    />
  );
}

/**
 * The head and the rows of a table in a card whose rows open something, for elements with the roles of
 * a table. A row is `relative` and its name is a link laid over it (`after:absolute after:inset-0`),
 * which a `<tr>` can't be in Safari's engine.
 */
export const LINK_TABLE = {
  head: "flex h-9 shrink-0 items-center gap-4 border-b border-border pr-4 pl-5 text-xs text-muted-foreground",
  row: "relative flex items-center gap-4 border-b border-border py-2.5 pr-4 pl-5 text-sm transition-colors last:border-b-0 hover:bg-accent has-[:focus-visible]:bg-accent",
} as const;

/** The check of the `RadioCard` that is chosen. The others show none. */
export function ChosenMark({ className }: { className?: string }) {
  return (
    <RadioCardIndicator className={cn("flex shrink-0", className)}>
      <svg viewBox="0 0 24 24" fill="none" aria-hidden className="size-[18px]">
        <circle cx="12" cy="12" r="10" className="fill-primary" />
        <path d="M7.5 12.5L10.6 15.4L16.5 9.2" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="stroke-primary-foreground" />
      </svg>
    </RadioCardIndicator>
  );
}

/** A quiet line under a card, with a small icon: what is true of everything in it. */
export function PageNote({ icon, children }: { icon: IconSvgElement; children: ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** Under what a member reads but can't change. */
export function ManagersNote() {
  return <PageNote icon={SquareLock02Icon}>Only owners and admins can change these.</PageNote>;
}

/** Where a page's drawer goes: beside the box the page scrolls in (./settings-main.tsx). */
export const PageDrawerContext = createContext<HTMLElement | null>(null);

/**
 * One thing of a page's list, opened over the page at its right, over all of it in a narrow one. It
 * covers nothing else: the chat beside it and the side panel stay in reach, and the list still scrolls.
 * The cursor goes into it, and back to the row when it closes. Esc closes it.
 */
export function PageDrawer({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const place = useContext(PageDrawerContext);
  const drawer = useRef<HTMLElement>(null);
  /** What had the cursor before. */
  const row = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const own = drawer.current;
    if (!own) return;
    const { activeElement } = document;
    if (activeElement instanceof HTMLElement && !own.contains(activeElement)) row.current = activeElement;
    own.focus({ preventScroll: true });
    return () => {
      // Not when the person went to another row meanwhile.
      if (!own.contains(document.activeElement)) return;
      requestAnimationFrame(() => !own.isConnected && row.current?.isConnected && row.current.focus({ preventScroll: true }));
    };
  }, [place]);
  const content = (
    <aside
      aria-label={label}
      ref={drawer}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || composing(event.nativeEvent)) return;
        event.preventDefault();
        onClose();
      }}
      className="absolute inset-y-0 right-0 z-30 flex w-[440px] max-w-full flex-col border-l border-line-raised bg-popover text-popover-foreground shadow-sheet outline-none @max-[620px]/page:w-full @max-[620px]/page:border-l-0"
    >
      {children}
    </aside>
  );
  return place ? createPortal(content, place) : content;
}

/**
 * One setting: its name (and a gray line under it) at the left, its control at the right, 44 high at
 * least. Where the two don't fit beside each other the control goes under the name, and so does a
 * field in a narrow page. An error under the control makes the row taller.
 */
export function SettingsRow({
  label,
  description,
  htmlFor,
  labelId,
  icon,
  height = 48,
  controlWidth = 300,
  textWidth = 160,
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
  /** 52 for a row in a list of rows with a gray line, also when it has none. */
  height?: 48 | 52;
  /** The control column: 300 for fields (240 in a page under 760, a line of its own under 620), `auto` for a button. */
  controlWidth?: 300 | "auto";
  /** The least the words keep beside the control. With less, the control goes to a line of its own. */
  textWidth?: 160 | 280;
  error?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-5 py-2 last:border-b-0",
        height === 52 ? "min-h-14" : "min-h-11",
        controlWidth === 300 && "@max-[620px]/page:py-3",
      )}
    >
      <div className={cn("flex min-w-0 items-center gap-3", textWidth === 280 ? "flex-[1_1_280px]" : "flex-[1_1_160px]")}>
        {icon ? (
          isIconSvg(icon) ? (
            <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            icon
          )
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <label id={labelId} htmlFor={htmlFor} className="text-[15px] leading-[22px] font-medium wrap-anywhere text-foreground">
            {label}
          </label>
          {description ? <div className="text-xs text-muted-foreground">{description}</div> : null}
        </div>
      </div>
      <div className={cn("flex max-w-full flex-col gap-1", controlWidth === 300 ? "w-[300px] @max-[760px]/page:w-60 @max-[620px]/page:w-full" : "min-w-0 items-end")}>
        <ControlSizeContext value={controlWidth === 300 ? "lg" : undefined}>{children}</ControlSizeContext>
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
  maxLength?: number;
  autoComplete?: string;
  /** Names the field for screen readers when no <label> points at it. */
  label?: string;
}) {
  const [draft, setDraft] = useState(value);
  const [saved, setSaved] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { typed, there } = useSaveOnLeave(() => void commit());
  // A new value from outside (another tab, a refetch) replaces an untouched draft.
  if (value !== saved && !saving) {
    setSaved(value);
    if (draft === saved) setDraft(value);
  }

  async function commit() {
    typed.current = false;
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
      const message = caught instanceof Error ? caught.message : "Couldn't save. Try again.";
      if (there.current) setError(message);
      else sayUnsaved(message);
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
        aria-invalid={error ? true : undefined}
        aria-busy={saving || undefined}
        onChange={(event) => {
          typed.current = true;
          setDraft(event.target.value);
          if (error) setError(null);
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          // They end or drop the word being composed, not the whole field.
          if (composing(event.nativeEvent)) return;
          if (event.key === "Enter") {
            event.preventDefault();
            void commit();
          } else if (event.key === "Escape") {
            typed.current = false;
            setDraft(value);
            setError(null);
          }
        }}
      />
      <FieldError>{error}</FieldError>
    </>
  );
}

/** A section with nothing in it: one quiet line where its rows would be, and at most one button. */
export function EmptyBox({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <SettingsCard className="min-h-11 flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-2.5">
      <p className="min-w-0 flex-[1_1_260px] text-sm text-muted-foreground">{children}</p>
      {action}
    </SettingsCard>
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

/** A quiet card in the shape of a list that is loading, or its rows alone inside a `SettingsCard`. */
export function SkeletonRows({ rows = 3, height = "h-12" }: { rows?: number; height?: string }) {
  return (
    <div
      aria-hidden
      className="flex flex-col rounded-xl border border-line-raised bg-card in-data-[slot=settings-card]:rounded-none in-data-[slot=settings-card]:border-0 in-data-[slot=settings-card]:bg-transparent"
    >
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={cn("flex items-center justify-between gap-6 border-b border-border px-5 last:border-b-0", height)}>
          <Skeleton className="h-2.5 w-40" />
          <Skeleton className="h-2.5 w-16" />
        </div>
      ))}
    </div>
  );
}

/** A list that didn't load: what went wrong, and Try again. Without a frame of its own inside a `SettingsCard`. */
export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-line-raised bg-card px-5 py-2.5 in-data-[slot=settings-card]:rounded-none in-data-[slot=settings-card]:border-0 in-data-[slot=settings-card]:bg-transparent">
      <p role="alert" className="min-w-0 flex-[1_1_200px] text-sm wrap-anywhere text-destructive">
        {error instanceof Error ? error.message : "This didn't load."}
      </p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** The ⋯ button at the end of a row: 24 square, a muted icon that turns ink on hover. */
export function RowMenuButton({ label, ...props }: { label: string } & ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} title={label} {...props}>
      <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
    </Button>
  );
}
