import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { ArrowDown01Icon, ArrowRight01Icon, HugeiconsIcon, LaptopIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { OutMark } from "@/features/cloud/cloud-bits";
import { isDesktop } from "./bridge";
import { FinderFolder } from "./folder-glyphs";
import { desktopAppOffer, type DesktopAppOffer } from "./mac-app";
import { browserArch, browserArchAsked, browserOs } from "./platform";

/*
 * "Get the desktop app" for people in a browser (./mac-app.ts), for their own OS: a link button
 * (Linux: a menu of its packages), the quiet links under it, and the strip under Files Home's ways
 * in. The Help menu and Settings › Account use the same offer. Inside the Otterflo app none of
 * them shows.
 */

/** The app to offer in this window, for the browser's OS, or null inside the app. */
export function useDesktopAppOffer(): DesktopAppOffer | null {
  const inApp = isDesktop();
  const nav = globalThis.navigator;
  const os = browserOs(nav);
  const [arch, setArch] = useState(() => browserArch(nav));
  // Windows' user agent says x64 even on Arm: only the high-entropy hint tells (Chromium browsers).
  useEffect(() => {
    if (inApp || os !== "windows") return;
    let live = true;
    void browserArchAsked(nav).then((asked) => {
      if (live && asked) setArch(asked);
    });
    return () => {
      live = false;
    };
  }, [inApp, os, nav]);
  return desktopAppOffer(import.meta.env as Record<string, string | undefined>, inApp, os, arch);
}

/** "Get the Windows app ↗": the latest release's file, from a new tab. On Linux a menu of its packages. */
export function GetDesktopAppButton({ offer, className }: { offer: DesktopAppOffer; className?: string }) {
  if (offer.url) {
    return (
      <a href={offer.url} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: "outline" }), className)}>
        {offer.label}
        <OutMark />
      </a>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="outline" className={className}>
            {offer.label}
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" className="size-3 text-muted-foreground" />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-60">
        <DesktopAppDownloadItems offer={offer} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A menu's downloads: each package with what it is for, then All downloads. */
export function DesktopAppDownloadItems({ offer }: { offer: DesktopAppOffer }) {
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>{offer.short}</DropdownMenuLabel>
        {offer.downloads.map((download) => (
          <DropdownMenuItem key={download.url} render={<a href={download.url} target="_blank" rel="noopener noreferrer" />}>
            <span className="w-16 shrink-0 font-medium">{download.label}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{download.detail}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem render={<a href={offer.allDownloads} target="_blank" rel="noopener noreferrer" />}>
        <span className="flex-1">All downloads</span>
        <OutMark className="text-muted-foreground" />
      </DropdownMenuItem>
    </>
  );
}

/**
 * The quiet line under an offer: Windows' other installer (Arm or x64) and All downloads, then
 * Windows' one-line note about the unknown publisher. Linux keeps its packages in the button's menu.
 */
export function DesktopAppLinks({ offer, className }: { offer: DesktopAppOffer; className?: string }) {
  const links = [...(offer.url ? offer.downloads : []).map((download) => ({ label: `${download.label} version`, url: download.url })), { label: "All downloads", url: offer.allDownloads }];
  return (
    <span className={cn("flex flex-col gap-0.5 text-xs text-muted-foreground", className)}>
      <span className="flex flex-wrap items-center gap-x-1.5">
        {links.map((link, index) => (
          <span key={link.url} className="flex items-center gap-1.5">
            {index > 0 ? <span aria-hidden>·</span> : null}
            <a href={link.url} target="_blank" rel="noopener noreferrer" className="text-link outline-none hover:underline focus-visible:underline">
              {link.label}
            </a>
          </span>
        ))}
      </span>
      {offer.note ? <span>{offer.note}</span> : null}
    </span>
  );
}

/**
 * Files Home's fourth way in for a new workspace, under its three cards and as wide as them: the
 * workspace on the visitor's computer (a drive in Finder on the Mac, a folder elsewhere), what the
 * app runs on, and Get the … app.
 */
export function MacAppStrip({ className }: { className?: string }) {
  const offer = useDesktopAppOffer();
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
        <span className="text-sm font-medium">{offer.workspaceLine}</span>
        <span className="text-xs text-muted-foreground">{offer.needs}</span>
        <DesktopAppLinks offer={offer} className="pt-0.5" />
      </span>
      <GetDesktopAppButton offer={offer} />
    </div>
  );
}
