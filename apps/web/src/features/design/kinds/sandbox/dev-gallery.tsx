import { Spinner } from "@otterflo/ui/components/spinner";
import { Cancel01Icon, CheckmarkCircle02Icon, CircleIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { createContext, useContext, useEffect, useState } from "react";
import { BoardPair } from "@/routes/dev/gallery-kit";
import { runSandboxChecks, type CheckResult } from "./dev-checks";

/*
 * Development only (`/dev/design-sandbox`, no backend): the design sandbox's checks, run once on
 * load through the real runner, frame and worker with the `test` runtime (./dev-checks.ts), shown
 * light and dark. `?other=<origin>` names the "another host" the network probes try (default
 * http://127.0.0.1:4396, where apps/web/test/sandbox/run.mjs listens and counts every request).
 * The frame's own document gets the same probes in that script.
 */

const ChecksContext = createContext<CheckResult[]>([]);

function otherHost(): string {
  const value = new URLSearchParams(window.location.search).get("other");
  try {
    return value ? new URL(value).origin : "http://127.0.0.1:4396";
  } catch {
    return "http://127.0.0.1:4396";
  }
}

function StatusIcon({ status }: { status: CheckResult["status"] }) {
  if (status === "running") return <Spinner variant="current" className="size-4 text-muted-foreground" />;
  if (status === "passed") return <HugeiconsIcon icon={CheckmarkCircle02Icon} aria-label="Passed" className="size-4 text-success" />;
  if (status === "failed") return <HugeiconsIcon icon={Cancel01Icon} aria-label="Failed" className="size-4 text-destructive" />;
  return <HugeiconsIcon icon={CircleIcon} aria-label="Waiting" className="size-4 text-muted-foreground/60" />;
}

function ChecksBoard() {
  const results = useContext(ChecksContext);
  const passed = results.filter((result) => result.status === "passed").length;
  const done = results.every((result) => result.status === "passed" || result.status === "failed");
  return (
    <div className="flex flex-col gap-3">
      <div className="text-xs text-muted-foreground">
        {done ? `${passed} of ${results.length} passed` : `Running… ${passed} of ${results.length} passed so far`}
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {results.map((result) => (
          <li key={result.id} className="flex items-start gap-3 px-3 py-2.5" data-check={result.id} data-status={result.status}>
            <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
              <StatusIcon status={result.status} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm">{result.title}</span>
                {result.ms !== undefined ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{(result.ms / 1000).toFixed(2)}s</span> : null}
              </div>
              {result.detail ? (
                <div className={cn("text-xs break-words", result.status === "failed" ? "text-destructive" : "text-muted-foreground")} data-detail>
                  {result.detail}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DesignSandboxGallery() {
  const [results, setResults] = useState<CheckResult[]>([]);
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    let live = true;
    const checks = runSandboxChecks(otherHost(), (next) => {
      if (live) setResults(next);
    });
    void checks.done.then(() => {
      if (live) setFinished(true);
    });
    return () => {
      live = false;
      checks.cancel();
    };
  }, []);

  return (
    <div className="min-h-svh bg-muted/40 px-8 py-8" data-sandbox-checks={finished ? "done" : "running"}>
      <div className="mx-auto flex max-w-[1400px] flex-col gap-10">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">The design sandbox</h1>
          <p className="max-w-[80ch] text-sm text-muted-foreground">
            Where a CAD model's or circuit board's code runs: an opaque-origin iframe with no network, and a worker inside it. Each check below
            is design code trying something, run once on this page through the real sandbox.
          </p>
        </div>
        <ChecksContext.Provider value={results}>
          <div data-shot="checks">
            <BoardPair id="checks" number="01" title="Checks" board={ChecksBoard} />
          </div>
        </ChecksContext.Provider>
      </div>
    </div>
  );
}
