import { useEffect, useState } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { returnPage, type ReturnPage } from "./endings";
import { announceReturn } from "./hand-off";
import { ProviderTile } from "./provider-tile";

/**
 * `/plugins/connected` (global): the tab a provider's sign-in comes back to (W121b's "Tab
 * closes"; contracts/plugins.md, "Through the connect service", step 4). It tells the tab that
 * started the connect, which takes it from there, and closes itself. A browser that keeps it open
 * says what happened (W150): the provider, how it ended, and Back to Otterflo, to the workspace's
 * Settings › Plugins.
 */
export function PluginConnectedPage() {
  const [stayed, setStayed] = useState<ReturnPage | null>(null);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const flow = query.get("flow");
    const status = query.get("status") ?? "";
    if (flow) announceReturn(flow, status);
    window.close();
    // Still here a moment later: this tab wasn't opened by Otterflo, or the browser keeps it.
    const timer = window.setTimeout(() => setStayed(returnPage(window.location.search)), 400);
    return () => window.clearTimeout(timer);
  }, []);
  if (!stayed) return null;
  return <ReturnView page={stayed} />;
}

export function ReturnView({ page }: { page: ReturnPage }) {
  const platform = useKbdPlatform();
  if (page.kind === "unknown") {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background px-6 text-center">
        <p className="text-sm text-muted-foreground">{page.line}</p>
        <a href={page.back} className={cn(buttonVariants({ variant: "outline" }))}>
          Back to Otterflo
        </a>
      </main>
    );
  }
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6 text-center">
      <div className="flex items-center gap-2">
        {page.provider ? (
          <ProviderTile provider={page.provider} size={44} />
        ) : (
          <span aria-hidden className="size-11 shrink-0 rounded-[11px] bg-muted" />
        )}
        <Dashes />
        {page.kind === "connected" ? (
          <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-success">
            <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12.5L10 17L19 7" />
            </svg>
          </span>
        ) : (
          <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-destructive bg-background">
            <svg aria-hidden width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--color-destructive)" strokeWidth="3" strokeLinecap="round">
              <path d="M18 6L6 18M6 6L18 18" />
            </svg>
          </span>
        )}
        <Dashes />
        <span className="flex size-11 shrink-0 items-center justify-center rounded-[11px] border border-border bg-background">
          <OtterMark size={20} title="Otterflo" />
        </span>
      </div>
      <div className="flex flex-col items-center gap-1">
        <h1 className="text-[15px] leading-5 font-semibold text-foreground">{page.title}</h1>
        <p className="text-xs text-muted-foreground">{page.line}</p>
      </div>
      <div className="flex items-center gap-2">
        <a href={page.back} className={cn(buttonVariants({ variant: "outline" }), "h-8 rounded-sm px-3")}>
          Back to Otterflo
        </a>
        <span className="flex h-5 items-center rounded-[4px] bg-muted px-1.5 text-2xs font-medium text-muted-foreground">
          {formatShortcut("mod+w", platform)} closes it
        </span>
      </div>
    </main>
  );
}

/** The dashed line between the marks. */
function Dashes() {
  return (
    <svg aria-hidden width="24" height="8" viewBox="0 0 24 8" className="shrink-0" fill="none" stroke="var(--color-border-focus)" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 4">
      <path d="M2 4H22" />
    </svg>
  );
}
