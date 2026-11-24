import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Clock01Icon, Globe02Icon, HugeiconsIcon, ServerStack01Icon, Tick02Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";
import { indicatorSteps, type IndicatorStep, type StepProgress } from "./steps";
import type { StepName } from "./types";

/*
 * The onboarding's frame (W55 to W60, W63): the 48px header with the step indicator, the 680px
 * column and the "Your workspace" panel on the right. W54 has no header: its indicator floats
 * at the top of the sign-up page.
 */

/** The five steps. Dashed circles are steps that can be skipped. */
export function StepIndicator({
  progress,
  onReturn,
  className,
}: {
  progress: StepProgress;
  /** Back to a step reached already; those steps become buttons. */
  onReturn?: (step: StepName) => void;
  className?: string;
}) {
  const steps = indicatorSteps(progress);
  return (
    <nav aria-label="Setup steps" className={cn("flex h-7 items-center gap-2", className)}>
      <ol className="flex items-center gap-2">
        {steps.map((step, index) => (
          <li key={step.id} className="flex items-center gap-2" aria-current={step.mark === "current" ? "step" : undefined}>
            {index > 0 ? <span aria-hidden className="h-px w-5 shrink-0 bg-border" /> : null}
            {onReturn && step.canReturn && step.id !== "signup" ? (
              <button
                type="button"
                onClick={() => onReturn(step.id as StepName)}
                title={`Back to ${step.label}`}
                className="rounded-md outline-none hover:[&_[data-label]]:text-foreground focus-visible:[&_[data-label]]:text-foreground"
              >
                <StepMarker step={step} />
              </button>
            ) : (
              <StepMarker step={step} />
            )}
          </li>
        ))}
      </ol>
      <span aria-hidden className="ml-2 h-4 w-px shrink-0 bg-border" />
      <span className="flex items-center gap-[5px] pl-2 text-2xs text-muted-foreground">
        <span aria-hidden className="size-2.5 shrink-0 rounded-full border border-dashed border-border-focus" />
        Can skip
      </span>
    </nav>
  );
}

function StepMarker({ step }: { step: IndicatorStep }) {
  const state = { done: "done", skipped: "skipped", current: "current", upcoming: step.skippable ? "can be skipped" : "next" }[step.mark];
  return (
    <span className="flex items-center gap-1.5" aria-label={`${step.label}, ${state}`}>
      {step.mark === "done" ? (
        <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full bg-tint text-tint-foreground">
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={3} className="size-[11px]" />
        </span>
      ) : step.mark === "skipped" ? (
        <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full border border-dashed border-border-focus text-muted-foreground">
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.5} className="size-[10px]" />
        </span>
      ) : (
        <span
          className={cn(
            "flex size-4.5 shrink-0 items-center justify-center rounded-full text-2xs",
            step.mark === "current"
              ? "bg-primary font-semibold text-primary-foreground"
              : cn("border border-border-focus font-medium text-muted-foreground", step.skippable && "border-dashed"),
          )}
        >
          {step.number}
        </span>
      )}
      <span data-label aria-hidden className={cn("text-xs", step.mark === "current" ? "font-semibold text-foreground" : "text-muted-foreground")}>
        {step.label}
      </span>
    </span>
  );
}

/** The header of the signed-in steps: the mark and "New workspace", the steps, then time left and the person. */
export function FlowHeader({
  progress,
  personName,
  timeLeft,
  host,
  onBack,
}: {
  progress: StepProgress;
  onBack?: (step: StepName) => void;
  personName: string;
  /** "About 40 s left"; null hides it. */
  timeLeft: string | null;
  /** A self-hosted install shows its host instead of the time (W63). */
  host?: string | null;
}) {
  return (
    <header className="flex h-12 shrink-0 items-center border-b border-border px-4">
      <div className="flex w-90 shrink-0 items-center gap-2.5 max-lg:w-auto">
        <OtterMark size={20} title="Otterflo" />
        <span className="text-sm font-medium max-lg:hidden">New workspace</span>
      </div>
      <div className="flex min-w-0 flex-1 justify-center overflow-x-auto">
        <StepIndicator progress={progress} onReturn={onBack} />
      </div>
      <div className="flex w-90 shrink-0 items-center justify-end gap-3 max-lg:w-auto">
        {host ? (
          <span className="flex items-center gap-[5px] text-xs text-muted-foreground max-lg:hidden">
            <HugeiconsIcon icon={ServerStack01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            {host}
          </span>
        ) : timeLeft ? (
          <span className="flex items-center gap-[5px] text-xs text-muted-foreground max-lg:hidden">
            <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            {timeLeft}
          </span>
        ) : null}
        <span
          aria-label={personName}
          className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-[10px] leading-3 font-semibold"
        >
          {initials(personName)}
        </span>
      </div>
    </header>
  );
}

/** The signed-in steps: the header, the 680px column (a page shortcut scope) and the preview panel. */
export function FlowLayout({ header, preview, children }: { header: ReactNode; preview: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-svh flex-col overflow-hidden bg-background text-foreground">
      {header}
      <div className="flex min-h-0 flex-1">
        <ShortcutScope page className="flex min-w-0 flex-1 flex-col items-center overflow-y-auto px-4 pt-9 pb-16">
          <main className="flex w-full max-w-170 flex-col gap-5">{children}</main>
        </ShortcutScope>
        <aside
          aria-label="Your workspace"
          className="flex w-85 shrink-0 flex-col gap-3.5 overflow-y-auto border-l border-border bg-sidebar px-5 py-6 max-lg:hidden"
        >
          {preview}
        </aside>
      </div>
    </div>
  );
}

/** A step's 22px title and its line, with a small chip on the right ("8 of 8 read · 9 s"). */
export function StepHeading({ title, subtitle, chip }: { title: string; subtitle: ReactNode; chip?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.015em]">{title}</h1>
        <p className="text-sm text-muted-foreground">{subtitle}</p>
      </div>
      {chip}
    </div>
  );
}

/** The grey chip at the right of a step's title. */
export function HeadingChip({ icon, iconClassName, children }: { icon: IconSvgElement; iconClassName?: string; children: ReactNode }) {
  return (
    <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-md bg-muted px-2 text-xs">
      <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden className={cn("size-3 text-muted-foreground", iconClassName)} />
      {children}
    </span>
  );
}

/** The line under a step: where to change it later, then its buttons. */
export function StepFooter({ icon, note, children }: { icon: IconSvgElement; note: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3.5">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">{note}</span>
      <span className="flex-1" />
      {children}
    </div>
  );
}

/** Where a finding came from: the globe and the site's pages, or Enrichment. */
export function SourceChip({ icon = Globe02Icon, children }: { icon?: IconSvgElement; children: ReactNode }) {
  return (
    <span className="flex h-4.5 shrink-0 items-center gap-1 rounded-sm bg-muted px-1.5 text-2xs text-muted-foreground">
      <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden className="size-[11px]" />
      {children}
    </span>
  );
}

/** The dashed arrow the boards draw between a thing and where it lands. */
export function DashedArrow({ className, agent = false }: { className?: string; agent?: boolean }) {
  return (
    <span aria-hidden className={cn("flex items-center", className)}>
      <span className={cn("h-0 flex-1 border-t-[1.5px] border-dashed", agent ? "border-agent" : "border-border-focus")} />
      <svg viewBox="0 0 24 24" className={cn("size-2.5 shrink-0", agent ? "text-agent" : "text-border-focus")}>
        <path d="M9 6C9 6 15 10.42 15 12C15 13.58 9 18 9 18" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** A check in a green disc (W54's done rows, W61's setup list). */
export function DoneDisc({ size = 16 }: { size?: 14 | 16 }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("shrink-0", size === 16 ? "size-4" : "size-3.5")}>
      <circle cx="12" cy="12" r="9" className="fill-success/10" />
      <path d="M8 12.5L10.8 15.2L16 9.5" fill="none" className="stroke-success" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A dashed circle: waiting, or not there yet. */
export function WaitingDisc({ size = 16 }: { size?: 14 | 16 }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("shrink-0", size === 16 ? "size-4" : "size-3.5")}>
      <circle cx="12" cy="12" r="8" fill="none" className="stroke-border-focus" strokeWidth="1.5" strokeDasharray="2.5 2.5" />
    </svg>
  );
}

/** Back (⌘[), to the step before: the same as clicking it in the step indicator. */
export function BackButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Button variant="ghost" size="lg" shortcut="mod+[" disabled={disabled} onClick={onClick}>
      Back
    </Button>
  );
}
