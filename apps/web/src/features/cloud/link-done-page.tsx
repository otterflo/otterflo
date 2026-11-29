import { useEffect, useState } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { CloudTile } from "./cloud-bits";
import { announceLinkReturn, linkDonePage } from "./hand-off";

/**
 * `/link-done` (global): the tab app.otterflo.com sends back after a link or an approval (W127's
 * "Tab closes"). It tells the tab that started it and closes itself. A browser that keeps it open
 * says what happened, as W150 does for a sign-in, with the way back to Settings › Otterflo Cloud.
 */
export function LinkDonePage() {
  const [stayed, setStayed] = useState<ReturnType<typeof linkDonePage> | null>(null);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    announceLinkReturn(query.get("status") ?? "", query.get("reason"));
    window.close();
    // Still here a moment later: this tab wasn't opened by Otterflo, or the browser keeps it.
    const timer = window.setTimeout(() => setStayed(linkDonePage(window.location.search)), 400);
    return () => window.clearTimeout(timer);
  }, []);
  if (!stayed) return null;
  return <LinkDoneView page={stayed} />;
}

export function LinkDoneView({ page }: { page: ReturnType<typeof linkDonePage> }) {
  const platform = useKbdPlatform();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6 text-center">
      <div className="flex items-center gap-2">
        <CloudTile size={48} className="size-11" />
        <Dashes />
        {page.kind === "failed" ? (
          <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-destructive bg-background">
            <svg aria-hidden width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--color-destructive)" strokeWidth="3" strokeLinecap="round">
              <path d="M18 6L6 18M6 6L18 18" />
            </svg>
          </span>
        ) : (
          <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-success">
            <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12.5L10 17L19 7" />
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
        {/* `/settings/…` without a workspace opens it in the last one (lib/links.ts). */}
        <a href="/settings/otterflo-cloud" className={cn(buttonVariants({ variant: "outline" }), "h-8 rounded-sm px-3")}>
          Back to Otterflo
        </a>
        <span className="flex h-5 items-center rounded-[4px] bg-muted px-1.5 text-2xs font-medium text-muted-foreground">{formatShortcut("mod+w", platform)} closes it</span>
      </div>
    </main>
  );
}

function Dashes() {
  return (
    <svg aria-hidden width="24" height="8" viewBox="0 0 24 8" className="shrink-0" fill="none" stroke="var(--color-border-focus)" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 4">
      <path d="M2 4H22" />
    </svg>
  );
}
