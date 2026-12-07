import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@otterflo/ui/components/table";
import { cn } from "@otterflo/ui/lib/utils";
import { LoadError, SettingsCard, SettingsPage, SettingsSection, SkeletonRows } from "@/features/settings/settings-page";
import { SCOREBOARD_WINDOWS, scoreboardQuery, type Scoreboard } from "./api";
import { CAP_LABELS, dayLabel, duration, REASON_LABELS, share, STEP_LABELS } from "./format";

/*
 * The scoreboard (contracts/product-api.md, "Scoreboard (server admins)"): what people do on this deployment, for the
 * people who run it. Counts and timings only. Settings › Server, for server admins.
 */
export function ScoreboardPage() {
  const [days, setDays] = useState<number>(30);
  const board = useQuery(scoreboardQuery(days));
  return (
    <SettingsPage
      title="Scoreboard"
      description="Everyone on this server, with no customer content. Days are UTC."
      action={<WindowSwitch days={days} onChange={setDays} />}
    >
      {board.isPending ? (
        <SkeletonRows rows={6} />
      ) : board.isError ? (
        <LoadError error={board.error} onRetry={() => void board.refetch()} />
      ) : (
        <ScoreboardBody board={board.data} />
      )}
    </SettingsPage>
  );
}

/** 7 · 30 · 90 days: the open one is indigo on the tint, its weight unchanged. */
function WindowSwitch({ days, onChange }: { days: number; onChange: (days: number) => void }) {
  return (
    <div role="group" aria-label="Window" className="flex h-7 items-center overflow-hidden rounded-md border border-border bg-background">
      {SCOREBOARD_WINDOWS.map((value, index) => (
        <button
          key={value}
          type="button"
          aria-pressed={value === days}
          onClick={() => onChange(value)}
          className={cn(
            "flex h-full items-center px-2.5 text-sm font-medium tabular-nums outline-none transition-colors hover:bg-accent focus-visible:bg-accent",
            index > 0 && "border-l border-border",
            value === days && "bg-tint text-tint-foreground hover:bg-tint focus-visible:bg-tint-hover",
          )}
        >
          {value} days
        </button>
      ))}
    </div>
  );
}

function ScoreboardBody({ board }: { board: Scoreboard }) {
  const signedUp = board.onboarding.find((step) => step.step === "signed_up")?.people ?? 0;
  const maxDay = Math.max(1, ...board.signups.byDay.map((day) => day.count));
  const maxReason = Math.max(1, ...board.failedRuns.byReason.map((reason) => reason.count));
  return (
    <>
      <SettingsSection title="Sign-ups" count={board.signups.total} aside={`${dayLabel(board.signups.byDay[0]?.day ?? board.since.slice(0, 10))} to today`}>
        <SettingsCard className="flex flex-col gap-2 p-4">
          <div className="flex h-24 items-end gap-px" role="img" aria-label={`${board.signups.total} sign-ups in ${board.days} days`}>
            {board.signups.byDay.map((day) => (
              <div key={day.day} title={`${dayLabel(day.day)}: ${day.count}`} className="flex h-full min-w-0 flex-1 items-end">
                <div className={cn("w-full rounded-t-[2px]", day.count ? "bg-primary" : "bg-border")} style={{ height: day.count ? `${(day.count / maxDay) * 100}%` : "2px" }} />
              </div>
            ))}
          </div>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>{dayLabel(board.signups.byDay[0]?.day ?? "")}</span>
            <span>Most in a day: {maxDay === 1 && board.signups.total === 0 ? 0 : maxDay}</span>
            <span>{dayLabel(board.signups.byDay.at(-1)?.day ?? "")}</span>
          </div>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Onboarding" aside="How far the people who signed up got">
        <SettingsCard className="flex flex-col gap-1.5 p-4">
          {board.onboarding.map((step) => (
            <BarRow key={step.step} label={STEP_LABELS[step.step]} value={step.people} max={Math.max(1, signedUp)} note={share(step.people, signedUp)} />
          ))}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Time to a first useful answer" aside="A run of theirs that finished, or a Search answer">
        <div className="grid grid-cols-4 gap-3">
          <Tile label="Got one" value={`${board.firstAnswer.answered} of ${board.firstAnswer.people}`} />
          <Tile label="Median" value={duration(board.firstAnswer.medianSeconds)} />
          <Tile label="75th percentile" value={duration(board.firstAnswer.p75Seconds)} />
          <Tile label="90th percentile" value={duration(board.firstAnswer.p90Seconds)} />
        </div>
      </SettingsSection>

      <SettingsSection
        title="Weekly active people"
        inset="md"
        aside="Sent a message, started a run, asked Search or changed a file, in each 7 days back from now"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Workspace</TableHead>
              <TableHead className="text-right">Members</TableHead>
              <TableHead className="text-right">This week</TableHead>
              <TableHead className="text-right">Last week</TableHead>
              <TableHead className="text-right">2 weeks ago</TableHead>
              <TableHead className="text-right">3 weeks ago</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {board.weeklyActive.workspaces.map((workspace) => (
              <TableRow key={workspace.id}>
                <TableCell className="max-w-0">
                  <div className="flex min-w-0 items-baseline gap-1.5">
                    <span className="truncate">{workspace.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{workspace.slug}</span>
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">{workspace.members}</TableCell>
                {workspace.active.map((count, week) => (
                  <TableCell key={week} className={cn("text-right tabular-nums", count === 0 && "text-muted-foreground")}>
                    {count}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {board.weeklyActive.more ? <p className="pl-2 text-xs text-muted-foreground">And {board.weeklyActive.more} more, quieter workspaces.</p> : null}
      </SettingsSection>

      <SettingsSection title="Failed runs" aside={`${board.failedRuns.failed} of ${board.failedRuns.ended} runs that ended (${share(board.failedRuns.failed, board.failedRuns.ended)})`}>
        <SettingsCard className="flex flex-col gap-1.5 p-4">
          {board.failedRuns.byReason.length === 0 ? (
            <p className="text-sm text-muted-foreground">No run failed.</p>
          ) : (
            board.failedRuns.byReason.map((reason) => (
              <BarRow key={reason.reason} label={REASON_LABELS[reason.reason]} value={reason.count} max={maxReason} tone="destructive" />
            ))
          )}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Limits reached">
        <SettingsCard className="flex flex-col p-1">
          {board.caps.map((cap) => (
            <div key={cap.cap} className="flex h-8 items-center justify-between gap-3 px-3 text-sm">
              <span>{CAP_LABELS[cap.cap]}</span>
              <span className={cn("tabular-nums", cap.count === 0 && "text-muted-foreground")}>{cap.count}</span>
            </div>
          ))}
        </SettingsCard>
      </SettingsSection>
    </>
  );
}

function BarRow({ label, value, max, note, tone = "primary" }: { label: string; value: number; max: number; note?: string; tone?: "primary" | "destructive" }) {
  return (
    <div className="flex h-6 items-center gap-3 text-sm">
      <span className="w-56 shrink-0 truncate">{label}</span>
      <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", tone === "destructive" ? "bg-destructive" : "bg-primary")} style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
      </div>
      <span className="w-10 shrink-0 text-right tabular-nums">{value}</span>
      {note !== undefined ? <span className="w-10 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{note}</span> : null}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <SettingsCard className="flex flex-col gap-1 p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-lg font-semibold tabular-nums">{value}</span>
    </SettingsCard>
  );
}
