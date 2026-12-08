import { Button } from "@otterflo/ui/components/button";
import { DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@otterflo/ui/components/dropdown-menu";
import { CloudIcon, HugeiconsIcon, InformationCircleIcon, LaptopIcon, Moon02Icon, Shield01Icon, UserIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { asleepText, macAccountLine, macAccountOf, onMacText, type MacWait } from "./macs";
import type { RunnerPresence, Where } from "./types";
import type { WhereOption } from "./where";

/*
 * "Runs on: Otterflo cloud | Alex's Mac" (W119): a two-way segmented control in the chat
 * composer's agent menu and the task's Start menu, the account line under the Mac, the line an
 * asleep Mac gets, the "on Alex's Mac" chip teammates see on its runs, and the card of a run that
 * waits for the Mac. Only Claude Code, Codex and Antigravity are offered a Mac, Antigravity for
 * chats only: a task's control shows its Mac off, with the API's sentence (features/runners/macs.ts).
 */

/** Whether W119's control applies: the person's Macs are the only places besides the cloud. */
export const showsRunsOn = (options: readonly WhereOption[]) =>
  options.some((option) => option.kind === "mac") && !options.some((option) => option.kind === "runner");

/** The laptop, with the Mac's state on its corner: green while it's online, gray while it's away. */
function MacMark({ presence, size = 15, dot = true }: { presence: RunnerPresence | null; size?: number; dot?: boolean }) {
  return (
    <span aria-hidden className="relative flex shrink-0">
      <HugeiconsIcon icon={LaptopIcon} strokeWidth={1.75} style={{ width: size, height: size }} />
      {dot && presence && presence !== "never" ? (
        <span
          className={cn(
            "absolute -right-0.5 -bottom-0.5 size-[7px] rounded-full border-[1.5px]",
            presence === "online" ? "border-background bg-success" : "border-muted bg-muted-foreground/60",
          )}
        />
      ) : null}
    </span>
  );
}

function SegmentLabel({ option, compact }: { option: WhereOption; compact: boolean }) {
  return option.kind === "mac" ? (
    <>
      <MacMark presence={option.presence} size={compact ? 14 : 15} dot={!compact} />
      <span className="truncate">{option.name}</span>
    </>
  ) : (
    <>
      <HugeiconsIcon icon={CloudIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{option.name}</span>
    </>
  );
}

const segmentClass = (selected: boolean, off: boolean) =>
  cn(
    "relative flex min-w-0 flex-1 basis-0 items-center justify-center gap-1.5 rounded-sm px-2 outline-none transition-colors",
    selected ? "bg-background font-medium text-foreground shadow-segment" : "text-muted-foreground",
    off ? "cursor-not-allowed opacity-55" : !selected && "hover:text-foreground focus-visible:text-foreground",
  );

/** The line under the control: the Mac's account for the run's agent, or why the Mac can't take the run. */
function RunsOnNote({ options, value }: { options: readonly WhereOption[]; value: Where }) {
  const picked = options.find((option) => option.where === value);
  const away = options.find((option) => option.kind === "mac" && option.reason?.kind === "away");
  if (picked?.kind === "mac" && !picked.reason) {
    return (
      <p className="flex items-center gap-1.5 px-2 pt-2 pb-1 text-xs text-muted-foreground">
        <HugeiconsIcon icon={UserIcon} strokeWidth={1.75} aria-hidden className="size-[13px] shrink-0" />
        <span className="truncate">{macAccountLine(macAccountOf(picked.runner, picked.agentId ?? undefined), picked.agentId ?? undefined)}</span>
      </p>
    );
  }
  const blocked = away ?? options.find((option) => option.kind === "mac" && option.reason);
  if (!blocked?.reason) return null;
  return (
    <p className="flex items-center gap-1.5 px-2 pt-2 pb-1 text-xs text-muted-foreground">
      <HugeiconsIcon icon={blocked.reason.kind === "away" ? Moon02Icon : InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-[13px] shrink-0" />
      <span className="truncate" title={blocked.reason.full}>
        {blocked.reason.kind === "away" ? asleepText(blocked.name) : blocked.reason.full}
      </span>
    </p>
  );
}

/** The chat composer's agent menu (W119, left): "Runs on", the control, and the line under it. */
export function RunsOnMenuGroup({
  options,
  value,
  onChange,
}: {
  options: readonly WhereOption[];
  value: Where;
  onChange: (where: Where) => void;
}) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>Runs on</DropdownMenuLabel>
      <div className="px-1.5">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => onChange(next as Where)}
          className="flex gap-0.5 rounded-md bg-muted p-[3px]"
          aria-label="Runs on"
        >
          {options.map((option) => (
            <DropdownMenuRadioItem
              key={option.where}
              value={option.where}
              disabled={Boolean(option.reason)}
              closeOnClick={false}
              title={option.reason?.full}
              className={cn(
                "h-[30px] pr-2 pl-2 text-[13px] data-disabled:opacity-55 [&_[data-slot=dropdown-menu-radio-item-indicator]]:hidden",
                segmentClass(option.where === value, Boolean(option.reason)),
                option.where === value ? "data-highlighted:bg-background" : "data-highlighted:bg-transparent data-highlighted:text-foreground",
              )}
            >
              <SegmentLabel option={option} compact={false} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </div>
      <RunsOnNote options={options} value={value} />
    </DropdownMenuGroup>
  );
}

/** The task's Start menu (W119, middle): "Runs on", the control, and the note on who may send work there. */
export function RunsOnRow({
  options,
  value,
  onChange,
  labelClassName,
}: {
  options: readonly WhereOption[];
  value: Where;
  onChange: (where: Where) => void;
  labelClassName?: string;
}) {
  return (
    <div className="flex flex-col gap-2.5 py-1">
      <div className="flex items-center gap-2">
        <span className={cn("shrink-0 text-sm text-foreground/80", labelClassName)}>Runs on</span>
        <div role="radiogroup" aria-label="Runs on" className="flex min-w-0 flex-1 gap-0.5 rounded-md bg-muted p-[3px]">
          {options.map((option) => {
            const selected = option.where === value;
            const off = Boolean(option.reason);
            return (
              <button
                key={option.where}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-disabled={off || undefined}
                title={option.reason?.full}
                onClick={() => !off && onChange(option.where)}
                className={cn("h-7 text-xs", segmentClass(selected, off))}
              >
                <SegmentLabel option={option} compact />
              </button>
            );
          })}
        </div>
      </div>
      {options.some((option) => option.where === value && option.kind === "mac") ? (
        <p className="flex items-start gap-1.5 rounded-sm bg-sidebar p-2 text-xs text-muted-foreground">
          <HugeiconsIcon icon={Shield01Icon} strokeWidth={2} aria-hidden className="mt-0.5 size-[13px] shrink-0" />
          <span>Only you can send work to your computer. It uses the same rules and approvals as the cloud.</span>
        </p>
      ) : (
        <RunsOnNote options={options} value={value} />
      )}
    </div>
  );
}

/** "on Alex's Mac" (W119, "What teammates see on the task"). */
export function MacChip({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn("inline-flex h-[22px] shrink-0 items-center gap-[5px] rounded-[5px] border border-border px-[7px] text-xs text-foreground", className)}>
      <HugeiconsIcon icon={LaptopIcon} strokeWidth={2} aria-hidden className="size-3" />
      {onMacText(name)}
    </span>
  );
}

/**
 * A run waiting for its person's Mac (W119, "If it went to sleep mid-run"): the laptop tile,
 * "Waiting for Alex's Mac", where it stopped, and, for its own person when the cloud can run it,
 * "Finish in Otterflo cloud" and "Wait" with what the cloud costs.
 */
export function MacWaitCard({
  wait,
  choice,
  onFinishInCloud,
  finishing,
  onWait,
  cloudCost,
  className,
}: {
  wait: MacWait;
  /** Whether "Finish in Otterflo cloud" and "Wait" show. */
  choice: boolean;
  onFinishInCloud?: () => void;
  finishing?: boolean;
  onWait?: () => void;
  /** "The cloud uses Acme's keys, so it costs Acme, not your plan". */
  cloudCost: string;
  className?: string;
}) {
  return (
    <div role="status" className={cn("flex flex-col gap-3 rounded-xl border border-border bg-background p-3.5", className)}>
      <div className="flex items-start gap-2.5">
        <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-[7px] bg-muted text-foreground">
          <HugeiconsIcon icon={LaptopIcon} strokeWidth={1.6} className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
          <span className="truncate text-sm font-semibold text-foreground">{wait.title}</span>
          <span className="truncate text-xs text-muted-foreground">{wait.detail}</span>
        </span>
      </div>
      {choice ? (
        <>
          <div className="flex items-center gap-2">
            <Button variant="outline" loading={finishing} onClick={onFinishInCloud}>
              <HugeiconsIcon icon={CloudIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
              Finish in Otterflo cloud
            </Button>
            <Button variant="ghost" onClick={onWait}>
              Wait
            </Button>
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
            <span>{cloudCost}</span>
          </p>
        </>
      ) : null}
    </div>
  );
}
