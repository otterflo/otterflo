import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Switch } from "@otterflo/ui/components/switch";
import { Alert02Icon, HugeiconsIcon, LaptopProgrammingIcon, UserIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { desktopMacRuns, type MacRuns, type WhenAway } from "./bridge";
import { ClaudeCodeMark } from "./claude-code-actions";
import { macRunsDescription, macRunsProblem, macRunsWith, WHEN_AWAY_OPTIONS, whenAwayLabel } from "./mac-runs";
import { desktopKeys } from "./queries";

/*
 * D19: "Run my tasks on this Mac" on Settings › This Mac. Tasks and chats the person starts can
 * run here, with their own Claude Code on their own plan (contracts/desktop.md, "Run my tasks on
 * this Mac"). Only they can send work here; routines and teammates' requests never come.
 */
export function MacRunsCard({
  macRuns,
  workspaceId,
  userId,
  device,
}: {
  macRuns: MacRuns;
  workspaceId: string;
  userId: string;
  /** This Mac's name, for the description while it is off. */
  device: string;
}) {
  const queryClient = useQueryClient();
  const bridge = desktopMacRuns();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const key = desktopKeys.macRuns(userId, workspaceId);
  const problem = macRunsProblem(macRuns, failure);

  const act = async (call: () => Promise<MacRuns>) => {
    setBusy(true);
    setFailure(null);
    try {
      queryClient.setQueryData(key, await call());
    } catch (error) {
      setFailure(error);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (on: boolean) => bridge && void act(() => bridge.setMacRuns(workspaceId, on, { userId }));
  const setWhenAway = (whenAway: WhenAway) => bridge && void act(() => bridge.setWhenAway(workspaceId, whenAway, { userId }));

  return (
    <div className={cn("flex flex-col rounded-lg bg-background", macRuns.on ? "border-[1.5px] border-primary" : "border border-border")}>
      <div className="flex items-center gap-3 px-4 py-3.5">
        <span aria-hidden className="flex size-[30px] shrink-0 items-center justify-center rounded-md bg-tint text-primary">
          <HugeiconsIcon icon={LaptopProgrammingIcon} strokeWidth={1.6} className="size-[18px]" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <span className="text-sm font-semibold text-foreground">Run my tasks on this Mac</span>
            <span className="flex h-[18px] items-center rounded-[4px] bg-tint px-1.5 text-[11px] font-medium text-primary">New</span>
          </span>
          <span className="text-xs text-muted-foreground">{macRunsDescription(macRuns.name ?? device)}</span>
        </div>
        <Switch
          checked={macRuns.on}
          disabled={busy || !bridge}
          onCheckedChange={(on) => toggle(on)}
          aria-label="Run my tasks on this Mac"
        />
      </div>
      {macRuns.on ? (
        <div className="flex flex-wrap gap-7 border-t border-border pt-3 pr-4 pb-3.5 pl-[58px]">
          <div className="flex flex-col gap-[5px]">
            <span className="text-xs text-muted-foreground">Who can send work here</span>
            <span className="flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-foreground">
              <HugeiconsIcon icon={UserIcon} strokeWidth={1.75} aria-hidden className="size-[13px] shrink-0" />
              Only you
            </span>
          </div>
          <div className="flex flex-col gap-[5px]">
            <span className="text-xs text-muted-foreground">Runs with</span>
            <span className="flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-foreground">
              <ClaudeCodeMark size={15} />
              {macRunsWith(macRuns)}
            </span>
          </div>
          <div className="flex flex-col gap-[5px]">
            <span className="text-xs text-muted-foreground">If this Mac sleeps</span>
            <Select value={macRuns.whenAway} onValueChange={(value) => value && setWhenAway(value as WhenAway)} disabled={busy}>
              <SelectTrigger aria-label="If this Mac sleeps" className="h-[26px] rounded-sm text-[13px]">
                <SelectValue>{(value: WhenAway) => whenAwayLabel(value)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {WHEN_AWAY_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="flex items-center gap-1.5 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">{problem}</span>
        </p>
      ) : null}
    </div>
  );
}
