import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ExternalMark } from "../github-bits";
import { errorText, pullCheckLogQuery, pullChecksQuery } from "./api";
import { usePullScope } from "./context";
import { checksCountText, checkState, checkText } from "./format";
import { CheckMark, FixWithOtterflo } from "./rail";
import type { PullCheck } from "./types";

/*
 * The Checks tab (from G3's rail): every check on the head with GitHub's summary, and for a failed
 * GitHub Actions job the end of its log, Fix with Otterflo and Open in GitHub.
 */

export function ChecksTab() {
  const { api, where, page } = usePullScope();
  const checks = useQuery(pullChecksQuery(api, where));
  const items = checks.data?.checks ?? page.checks.items;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto px-6 pt-[18px] pb-10">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-foreground">Checks on {page.headBranch}</h2>
        <span className="text-xs text-muted-foreground">{checksCountText({ total: items.length, passed: items.filter((check) => checkState(check) === "passed").length })}</span>
      </div>
      {checks.isError ? <p className="text-xs text-muted-foreground">{errorText(checks.error, "The checks didn't load.")}</p> : null}
      {items.length === 0 ? (
        <p className="rounded-xl border border-border px-4 py-6 text-center text-sm text-muted-foreground">No checks ran on this branch.</p>
      ) : (
        <ul className="flex flex-col rounded-xl border border-border">
          {items.map((check) => (
            <CheckRow key={check.id} check={check} />
          ))}
        </ul>
      )}
    </div>
  );
}

export function CheckRow({ check, defaultLogOpen = false }: { check: PullCheck; defaultLogOpen?: boolean }) {
  const failed = checkState(check) === "failed";
  const [logOpen, setLogOpen] = useState(defaultLogOpen);
  return (
    <li className="flex flex-col gap-1.5 border-b border-border px-4 py-3 last:border-b-0">
      <div className="flex items-center gap-2.5">
        <CheckMark check={check} />
        <span className="min-w-0 truncate text-sm font-medium text-foreground">{check.name}</span>
        {check.required ? <span className="shrink-0 rounded-sm bg-muted px-1.5 text-2xs leading-[18px] text-muted-foreground">Required</span> : null}
        <span className={cn("ml-auto shrink-0 text-xs", failed ? "text-destructive" : "text-muted-foreground")}>{checkText(check)}</span>
        {check.url ? (
          <a href={check.url} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
            Open in GitHub
            <ExternalMark />
          </a>
        ) : null}
      </div>
      {check.summary ? <p className="pl-[26px] text-xs break-words whitespace-pre-wrap text-muted-foreground">{check.summary}</p> : null}
      {failed ? (
        <div className="flex items-center gap-3 pl-[26px]">
          <FixWithOtterflo check={check.name} />
          {check.logAvailable ? (
            <Button variant="ghost" size="sm" aria-expanded={logOpen} onClick={() => setLogOpen(!logOpen)}>
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-start" className={cn("transition-transform", !logOpen && "-rotate-90")} />
              {logOpen ? "Hide the log" : "Show the log"}
            </Button>
          ) : null}
        </div>
      ) : null}
      {failed && check.logAvailable && logOpen ? <CheckLog check={check} /> : null}
    </li>
  );
}

function CheckLog({ check }: { check: PullCheck }) {
  const { api, where } = usePullScope();
  const log = useQuery(pullCheckLogQuery(api, where, check.id));
  if (log.isPending) {
    return (
      <span className="flex items-center gap-2 pl-[26px] text-xs text-muted-foreground">
        <Spinner variant="current" className="size-3.5" />
        Reading the log…
      </span>
    );
  }
  if (log.isError) return <p className="pl-[26px] text-xs text-muted-foreground">{errorText(log.error, "The log didn't load.")}</p>;
  return (
    <div className="ml-[26px] flex flex-col gap-1">
      {log.data.truncated ? <span className="text-[12px] leading-4 text-muted-foreground">The end of the log</span> : null}
      <pre className="max-h-80 overflow-auto rounded-md bg-muted px-3 py-2 font-mono text-[12px] leading-[18px] whitespace-pre text-foreground">{log.data.lines.join("\n")}</pre>
    </div>
  );
}
