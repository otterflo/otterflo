import { Link } from "@tanstack/react-router";
import { HugeiconsIcon, InformationCircleIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import type { RunNotice } from "./run-notice";

/**
 * A run's notice (`run.notice`, ./run-notice.ts) as a line of its own: the API's sentence, then Plugins › GitHub when that is where it
 * is fixed. Chat run views and task run cards show it before the agent's work.
 */
export function RunNoticeLine({ notice, className }: { notice: RunNotice; className?: string }) {
  return (
    <p role="status" className={cn("flex items-start gap-2 text-xs text-muted-foreground", className)}>
      <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0 text-tag-blue-foreground" />
      <span>
        {notice.text}
        {notice.link === "plugins_github" ? (
          <>
            {" "}
            <Link {...at.githubPlugin()} className="text-link hover:underline">
              Plugins › GitHub
            </Link>
          </>
        ) : null}
      </span>
    </p>
  );
}
