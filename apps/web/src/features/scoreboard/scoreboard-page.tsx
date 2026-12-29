import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Segmented } from "@otterflo/ui/components/segmented";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@otterflo/ui/components/table";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import { EmptyBox, LoadError, SettingsCard, SettingsPage, SettingsSection, SettingsTable, SkeletonRows } from "@/features/settings/settings-page";
import { isApiError } from "@/lib/http/errors";
import { SCOREBOARD_WINDOWS, scoreboardQuery, type Scoreboard } from "./api";
import { CAP_LABELS, dayLabel, duration, REASON_LABELS, share, STEP_LABELS } from "./format";

/*
 * The scoreboard (contracts/product-api.md, "Scoreboard (server admins)"): what people do on this deployment, for the
 * people who run it. Counts and timings only. Settings › Server, for server admins.
 */
export function ScoreboardPage() {
  const [days, setDays] = useState<number>(30);
  const board = useQuery(scoreboardQuery(days));
  // Someone who typed the address: another window or another try shows them nothing either.
  const notTheirs = isApiError(board.error, "forbidden");
  return (
    <SettingsPage
      title="Scoreboard"
      description="Everyone on this server, with no customer content. Days are UTC."
      action={
        notTheirs ? null : (
          <Segmented
            label="Window"
            value={String(days)}
            onChange={(value) => setDays(Number(value))}
            items={SCOREBOARD_WINDOWS.map((value) => ({ value: String(value), label: `${value} days` }))}
          />
        )
      }
    >
      {board.isPending ? (
        <SkeletonRows rows={6} />
      ) : notTheirs ? (
        <EmptyBox>{board.error?.message}</EmptyBox>
      ) : board.isError ? (
        <LoadError error={board.error} onRetry={() => void board.refetch()} />
      ) : (
        <ScoreboardBody board={board.data} />
      )}
    </SettingsPage>
  );
}

function ScoreboardBody({ board }: { board: Scoreboard }) {
  const signedUp = board.onboarding.find((step) => step.step === "signed_up")?.people ?? 0;
  const maxDay = Math.max(1, ...board.signups.byDay.map((day) => day.count));
  const maxReason = Math.max(1, ...board.failedRuns.byReason.map((reason) => reason.count));
  return (
    <>
      <SettingsSection title="Sign-ups" count={board.signups.total} aside={`${dayLabel(board.signups.byDay[0]?.day ?? board.since.slice(0, 10))} to today`}>
        <SettingsCard className="gap-2 px-5 py-4">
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
        <SettingsCard className="gap-1.5 px-5 py-4 @max-[620px]/page:gap-3">
          {board.onboarding.map((step) => (
            <BarRow key={step.step} label={STEP_LABELS[step.step]} value={step.people} max={Math.max(1, signedUp)} note={share(step.people, signedUp)} />
          ))}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Time to a first useful answer" aside="A run of theirs that finished, or a Search answer">
        <div className="grid grid-cols-4 gap-3 @max-[680px]/page:grid-cols-2">
          <Tile label="Got one" value={`${board.firstAnswer.answered} of ${board.firstAnswer.people}`} />
          <Tile label="Median" value={duration(board.firstAnswer.medianSeconds)} />
          <Tile label="75th percentile" value={duration(board.firstAnswer.p75Seconds)} />
          <Tile label="90th percentile" value={duration(board.firstAnswer.p90Seconds)} />
        </div>
      </SettingsSection>

      <SettingsSection
        title="Weekly active people"
        aside="Sent a message, started a run, asked Search or changed a file, in each 7 days back from now"
      >
        {/* It ends with a number, where a table's last column mostly holds a button. */}
        <SettingsTable className="[&_:is(th,td):last-child]:pr-5">
          <TableHeader>
            <TableRow>
              <TableHead>Workspace</TableHead>
              <TableHead className="w-20 text-right @max-[760px]/page:hidden">Members</TableHead>
              <TableHead className="w-21 text-right">This week</TableHead>
              <TableHead className="w-21 text-right @max-[620px]/page:pr-5!">Last week</TableHead>
              <TableHead className="w-24 text-right @max-[620px]/page:hidden">2 weeks ago</TableHead>
              <TableHead className="w-24 text-right @max-[620px]/page:hidden">3 weeks ago</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {board.weeklyActive.workspaces.map((workspace) => (
              <TableRow key={workspace.id} className="hover:bg-transparent">
                <TableCell className="h-11 py-2" onPointerEnter={showCutText}>
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span {...CUT} className="truncate">
                      {workspace.name}
                    </span>
                    <span className="truncate text-xs text-muted-foreground @max-[760px]/page:hidden">{workspace.slug}</span>
                  </span>
                  <span className="hidden text-xs whitespace-normal text-muted-foreground @max-[760px]/page:block">
                    {workspace.members} {workspace.members === 1 ? "member" : "members"}
                    <span className="hidden @max-[620px]/page:inline">
                      {" "}
                      · {workspace.active[2] ?? 0} and {workspace.active[3] ?? 0} before that
                    </span>
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums @max-[760px]/page:hidden">{workspace.members}</TableCell>
                {workspace.active.map((count, week) => (
                  <TableCell key={week} className={cn("text-right tabular-nums", count === 0 && "text-muted-foreground", week === 1 && "@max-[620px]/page:pr-5!", week > 1 && "@max-[620px]/page:hidden")}>
                    {count}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </SettingsTable>
        {board.weeklyActive.more ? <p className="text-xs text-muted-foreground">And {board.weeklyActive.more} more, quieter workspaces.</p> : null}
      </SettingsSection>

      <SettingsSection title="Failed runs" aside={`${board.failedRuns.failed} of ${board.failedRuns.ended} runs that ended (${share(board.failedRuns.failed, board.failedRuns.ended)})`}>
        <SettingsCard className="gap-1.5 px-5 py-4 @max-[620px]/page:gap-3">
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
        <SettingsCard>
          {board.caps.map((cap) => (
            <div key={cap.cap} className="flex min-h-10 items-center justify-between gap-4 border-b border-border px-5 py-2 text-sm last:border-b-0">
              <span className="min-w-0">{CAP_LABELS[cap.cap]}</span>
              <span className={cn("shrink-0 tabular-nums", cap.count === 0 && "text-muted-foreground")}>{cap.count}</span>
            </div>
          ))}
        </SettingsCard>
      </SettingsSection>
    </>
  );
}

/** A name, its bar and its number; in a narrow page the bar stands under the two. */
function BarRow({ label, value, max, note, tone = "primary" }: { label: string; value: number; max: number; note?: string; tone?: "primary" | "destructive" }) {
  return (
    <div className="flex min-h-6 items-center gap-x-3 gap-y-1.5 text-sm @max-[620px]/page:flex-wrap">
      <span className="w-56 shrink-0 truncate @max-[620px]/page:w-auto @max-[620px]/page:min-w-0 @max-[620px]/page:flex-1">{label}</span>
      <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-meter-track @max-[620px]/page:order-1 @max-[620px]/page:flex-none @max-[620px]/page:basis-full">
        <div className={cn("h-full rounded-full", tone === "destructive" ? "bg-destructive" : "bg-primary")} style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
      </div>
      <span className="w-10 shrink-0 text-right tabular-nums">{value}</span>
      {note !== undefined ? <span className="w-10 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{note}</span> : null}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <SettingsCard className="gap-1 px-4 py-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-lg font-semibold tabular-nums">{value}</span>
    </SettingsCard>
  );
}
