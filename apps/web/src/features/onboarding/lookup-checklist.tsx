import type { ReactNode } from "react";
import { Spinner } from "@otterflo/ui/components/spinner";
import {
  Briefcase01Icon,
  Building03Icon,
  Globe02Icon,
  HugeiconsIcon,
  Image01Icon,
  PaintBoardIcon,
  PlugSocketIcon,
  Shield01Icon,
  TextAlignLeftIcon,
  TextIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { DoneDisc, WaitingDisc } from "./frame";
import { CHECK_ORDER, checkLabel, lookupCount, runningCheck } from "./lookup";
import type { CheckId, Lookup, LookupCheck } from "./types";

const ICONS: Record<CheckId, IconSvgElement> = {
  homepage: Globe02Icon,
  name: TextIcon,
  logo: Image01Icon,
  colors: PaintBoardIcon,
  businessType: Briefcase01Icon,
  description: TextAlignLeftIcon,
  tools: PlugSocketIcon,
  enrichment: Building03Icon,
};

/**
 * W54's right card: the lookup reading the site while the person checks their inbox. It shows
 * progress only; what it found waits for the verified email and opens on the next step.
 */
export function LookupChecklist({ lookup, domain }: { lookup: Lookup | null; domain: string }) {
  if (lookup?.status === "failed") return <LookupFailed domain={domain} message={lookup.error?.message ?? "Couldn't read the site."} />;
  const { done, total } = lookupCount(lookup);
  const running = !lookup || lookup.status === "running";
  const current = runningCheck(lookup);
  return (
    <section aria-label={`Reading ${domain}`} className="flex w-full flex-col rounded-xl border border-foreground/10 bg-background">
      <div className="flex items-center gap-2.5 border-b border-border px-4 pt-3.5 pb-3">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] bg-agent-tint text-agent">
          <HugeiconsIcon icon={Globe02Icon} strokeWidth={1.75} aria-hidden className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold">
            {running ? "Reading" : "Read"} {domain}
          </span>
          <span className="text-xs text-muted-foreground">{running ? "While you check your inbox" : "Ready when you are"}</span>
        </div>
        <span className={cn("flex items-center gap-1.5 text-xs font-medium", running ? "text-agent-foreground" : "text-success")} aria-live="polite">
          {running ? <Spinner className="size-3.5" /> : <DoneDisc size={14} />}
          {done} of {total}
        </span>
      </div>
      <ul className="flex flex-col py-1.5">
        {(lookup?.checks ?? pendingChecks()).map((check) => (
          <CheckRow key={check.id} check={check} running={check.id === current} pagesRead={lookup?.pagesRead ?? 0} />
        ))}
      </ul>
      <div className="flex items-center gap-2 border-t border-border px-4 py-2.5">
        <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <p className="text-xs text-muted-foreground">Public pages only. Nothing is applied until you confirm.</p>
      </div>
    </section>
  );
}

function pendingChecks(): LookupCheck[] {
  return CHECK_ORDER.map((id) => ({ id, status: "pending" }));
}

function CheckRow({ check, running, pagesRead }: { check: LookupCheck; running: boolean; pagesRead: number }) {
  const muted = check.status !== "found" && !running;
  let detail: ReactNode;
  if (check.status === "skipped" && check.id === "enrichment") {
    detail = (
      <span className="flex h-4.5 items-center rounded-sm border border-border bg-muted px-1.5 text-2xs font-medium text-muted-foreground">
        Enrichment · hosted only
      </span>
    );
  } else if (running) {
    detail = (
      <span className="flex items-center gap-1.5">
        <span aria-hidden className="h-1.5 w-24 shrink-0 animate-pulse rounded-[3px] bg-agent/25 motion-reduce:animate-none" />
        <span aria-hidden className="h-1.5 w-12 shrink-0 rounded-[3px] bg-agent/15" />
      </span>
    );
  } else if (check.status === "found") {
    detail = <span className="text-xs text-muted-foreground">{check.id === "homepage" ? `${pagesRead} ${pagesRead === 1 ? "page" : "pages"} read` : "Found"}</span>;
  } else if (check.status === "none" || check.status === "skipped") {
    detail = <span className="text-xs text-muted-foreground">{check.status === "none" ? "Not found" : "Not read"}</span>;
  } else {
    detail = <span className="text-xs text-muted-foreground">{check.id === "tools" ? "Scripts and widgets" : "Waiting"}</span>;
  }
  return (
    <li className={cn("flex h-8.5 shrink-0 items-center gap-2.5 px-4", running && "bg-agent-tint")}>
      {check.status === "found" ? <DoneDisc /> : running ? <Spinner className="size-4" /> : <WaitingDisc />}
      <HugeiconsIcon
        icon={ICONS[check.id]}
        strokeWidth={1.75}
        aria-hidden
        className={cn("size-3.5 shrink-0", running ? "text-agent-foreground" : "text-muted-foreground")}
      />
      <span className={cn("w-27 shrink-0 text-sm", running ? "font-medium text-agent-foreground" : muted ? "text-muted-foreground" : "text-foreground")}>
        {checkLabel(check.id)}
      </span>
      <span className="flex min-w-0 flex-1 items-center">{detail}</span>
    </li>
  );
}

/** The site couldn't be read: say why in one line; the plain form comes next. */
function LookupFailed({ domain, message }: { domain: string; message: string }) {
  return (
    <section aria-label={`Reading ${domain}`} className="flex w-full items-center gap-2.5 rounded-xl border border-foreground/10 bg-background px-4 py-3.5">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-muted">
        <HugeiconsIcon icon={Globe02Icon} strokeWidth={1.75} aria-hidden className="size-4" />
      </span>
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-semibold">Couldn't read {domain}</span>
        <span className="text-xs text-muted-foreground">{message} You fill in the basics instead.</span>
      </div>
    </section>
  );
}
