import { buttonVariants } from "@otterflo/ui/components/button";
import { ArrowRight01Icon, HugeiconsIcon, LaptopIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { OutMark } from "@/features/cloud/cloud-bits";
import { isDesktop } from "./bridge";
import { FinderFolder } from "./folder-glyphs";
import { macAppOffer, type MacAppOffer } from "./mac-app";

/*
 * "Get the Mac app" for people in a browser (./mac-app.ts): a link button, and the strip under
 * Files Home's ways in. The Help menu and Settings › Account use the same offer. Inside the
 * Otterflo app none of them shows.
 */

/** The app to offer in this window, or null inside the app. */
export function useMacAppOffer(): MacAppOffer | null {
  return macAppOffer(import.meta.env as Record<string, string | undefined>, isDesktop());
}

/** "Get the Mac app ↗": the latest release's DMG, from a new tab. */
export function GetMacAppButton({ offer, className }: { offer: MacAppOffer; className?: string }) {
  return (
    <a href={offer.url} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: "outline" }), className)}>
      Get the Mac app
      <OutMark />
    </a>
  );
}

/**
 * Files Home's fourth way in for a new workspace, under its three cards and as wide as them: the
 * workspace as a drive in Finder, what the app runs on, and Get the Mac app.
 */
export function MacAppStrip({ className }: { className?: string }) {
  const offer = useMacAppOffer();
  if (!offer) return null;
  return (
    <div className={cn("flex w-full max-w-[740px] flex-wrap items-center gap-x-4 gap-y-2.5 rounded-xl border border-border px-4 py-3", className)}>
      <span aria-hidden className="flex shrink-0 items-center gap-2">
        <span className="flex size-7 items-center justify-center rounded-[7px] border border-border bg-background text-muted-foreground">
          <HugeiconsIcon icon={LaptopIcon} strokeWidth={1.5} className="size-4" />
        </span>
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} className="size-3.5 text-muted-foreground" />
        <FinderFolder size={26} />
      </span>
      <span className="flex min-w-[220px] flex-1 flex-col gap-px">
        <span className="text-sm font-medium">Your workspace as a drive in Finder</span>
        <span className="text-xs text-muted-foreground">{offer.needs}</span>
      </span>
      <GetMacAppButton offer={offer} />
    </div>
  );
}
