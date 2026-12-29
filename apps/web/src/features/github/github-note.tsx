import { useState, type ReactNode } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@otterflo/ui/components/collapsible";
import { ArrowDown01Icon, HugeiconsIcon, InformationCircleIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ExternalMark } from "./github-bits";

/**
 * Why something from GitHub isn't shown, in one quiet line: GitHub's limit, a permission nobody accepted
 * yet, GitHub away. With the place where somebody can put it right, and GitHub's own words behind
 * "Details" when it said more. Nothing here is broken in Otterflo, so it is never red or amber.
 */
export function GithubNote({
  message,
  url = null,
  linkLabel = "Open on GitHub",
  detail = null,
  children,
  className,
}: {
  message: string;
  /** GitHub's page about it. */
  url?: string | null;
  linkLabel?: string;
  detail?: string | null;
  /** What helps here: "Try again". */
  children?: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} role="status" data-slot="github-note" className={cn("min-w-0 text-xs text-muted-foreground", className)}>
      <div className="flex min-w-0 items-start gap-2">
        <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
          <span dir="auto" className="min-w-0 wrap-anywhere">
            {message}
          </span>
          {url ? (
            <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-link outline-none hover:underline focus-visible:underline">
              {linkLabel}
              <ExternalMark />
            </a>
          ) : null}
          {detail ? (
            <CollapsibleTrigger className="inline-flex shrink-0 items-center gap-0.5 outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline">
              Details
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className={cn("size-3 transition-transform", open && "rotate-180")} />
            </CollapsibleTrigger>
          ) : null}
          {children}
        </div>
      </div>
      {detail ? (
        <CollapsibleContent>
          <pre className="mt-1.5 ml-[22px] max-h-40 overflow-auto rounded-md bg-muted px-2.5 py-2 font-mono text-[11px] leading-4 whitespace-pre-wrap">{detail}</pre>
        </CollapsibleContent>
      ) : null}
    </Collapsible>
  );
}
