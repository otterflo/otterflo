import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { ArrowUpRight01Icon, Copy01Icon, Download04Icon, HugeiconsIcon, Key01Icon, LockKeyIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { guideUrl } from "@/lib/guide";
import { OutLink } from "@/features/cloud/cloud-bits";
import { copyText } from "@/features/runners/setup-block";
import { approvePage, installCommand } from "@/features/runners/setup-commands";

/**
 * "From your network" on hosted Otterflo (W37, W104): the one command that installs the Otterflo
 * runner on a machine next to the database, what it does, and, until a runner of the workspace
 * connects, the wait for it, which ends by itself: the page asks for the runners every few
 * seconds. contracts/run-locations.md, "Install" and "Signing the runner in: a code".
 */
export function RunnerInstall({ origin, workspaceName, waiting, className }: { origin: string; workspaceName: string; waiting: boolean; className?: string }) {
  const command = installCommand(origin);
  const facts: ReadonlyArray<{ icon: IconSvgElement; text: string }> = [
    { icon: Download04Icon, text: "Installs otterflo-runner, checked against Otterflo's signing key" },
    { icon: Key01Icon, text: `Signs it in with a code you approve at ${approvePage(origin)}, for ${workspaceName}` },
    { icon: ArrowUpRight01Icon, text: "Connects out to Otterflo: nothing needs to reach it" },
    { icon: LockKeyIcon, text: "Keeps the database password on that machine. Every query is read-only" },
  ];
  return (
    <div className={cn("flex flex-col gap-3 rounded-xl border border-border p-3.5", className)}>
      <p className="text-sm">On a Linux machine that can reach the database, with Docker 24 or later, run:</p>
      <div className="flex h-10 items-center gap-2 rounded-lg border border-border bg-background pr-1.5 pl-3">
        <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground select-all">{command}</code>
        <Button variant="outline" size="sm" onClick={() => copyText(command, "Command")}>
          <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
          Copy
        </Button>
      </div>
      <ul aria-label="What it does" className="grid grid-cols-1 gap-x-5 gap-y-1.5 sm:grid-cols-2">
        {facts.map((fact) => (
          <li key={fact.text} className="flex items-start gap-2 text-xs text-muted-foreground">
            <HugeiconsIcon icon={fact.icon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0" />
            {fact.text}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-border pt-3">
        {waiting ? (
          <span role="status" className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
            <Spinner variant="current" className="size-3.5 shrink-0 text-primary" aria-hidden />
            Waiting for a runner to connect. This page updates by itself.
          </span>
        ) : (
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">Once it connects, pick it above.</span>
        )}
        <OutLink href={guideUrl("runner")}>How the runner works</OutLink>
      </div>
    </div>
  );
}
