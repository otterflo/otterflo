import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Copy01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { guideUrl } from "@/lib/guide";
import { OutLink } from "@/features/cloud/cloud-bits";
import { copyText } from "@/features/runners/setup-block";
import { approvePage, installCommand } from "@/features/runners/setup-commands";

/**
 * "From your network" on hosted Otterflo: the one command that installs the Otterflo runner on a machine next
 * to the database, and what it does. Until a runner of the workspace connects it waits for one, and that ends
 * by itself: the page asks for the runners every few seconds. contracts/run-locations.md, "Install" and
 * "Signing the runner in: a code".
 */
export function RunnerInstall({ origin, workspaceName, waiting }: { origin: string; workspaceName: string; waiting: boolean }) {
  const command = installCommand(origin);
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-line-raised px-4 py-3.5">
      <p className="text-sm">On a Linux machine that can reach the database, with Docker 24 or later, run:</p>
      <div className="flex min-h-10 items-center gap-2 rounded-lg bg-commands py-1.5 pr-2 pl-3 text-commands-foreground">
        <code title={command} className="min-w-0 flex-1 truncate font-mono text-[12px] select-all">
          {command}
        </code>
        <Button variant="outline" size="sm" onClick={() => copyText(command, "Command")}>
          <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" />
          Copy
        </Button>
      </div>
      <ul aria-label="What it does" className="flex list-disc flex-col gap-1 pl-4 text-xs text-muted-foreground marker:text-border-focus">
        <li>Installs otterflo-runner, checked against Otterflo’s signing key.</li>
        <li>
          Signs it in with a code you approve at {approvePage(origin)}, for {workspaceName}.
        </li>
        <li>Connects out to Otterflo. Nothing needs to reach it.</li>
        <li>Leaves the database’s password on that machine. Every query is read-only.</li>
      </ul>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line-subtle pt-3 text-xs text-muted-foreground">
        <span role="status" className="flex min-w-0 flex-1 basis-60 items-center gap-2">
          {waiting ? <Spinner variant="current" aria-hidden className="size-3.5 shrink-0" /> : null}
          {waiting ? "Waiting for a runner to connect. The page goes on by itself." : "Once it connects, pick it above."}
        </span>
        <OutLink href={guideUrl("runner")}>How the runner works</OutLink>
      </div>
    </div>
  );
}
