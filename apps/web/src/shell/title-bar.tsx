import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { isDesktop } from "@/features/desktop/bridge";
import { useDesktopPlatform } from "@/features/desktop/queries";
import { useCommandPalette } from "./command-palette-state";
import { LayoutControls } from "./layout-controls";

/**
 * The title bar (W04, W77, W78): 38 high on the sidebar gray. The otter at the left (in a browser,
 * 20 px in, so it centers over the 60 px activity bar's icons; in the Otterflo app, after the
 * traffic lights, on their line), the command
 * search in the middle (⌘K), and the page's layout buttons at the right (./layout-controls).
 * Workspaces and the account are the workspace square's menu at the bottom of the activity bar
 * (W75, ./account-menu).
 */
export function TitleBar() {
  // In the Otterflo app (D11) the bar moves the window; on the Mac its traffic lights sit at the left.
  const desktop = isDesktop();
  const platform = useDesktopPlatform();
  const lights = desktop && platform.os === "macos";
  return (
    <header
      data-tauri-drag-region={desktop ? "deep" : undefined}
      className={cn("flex h-[38px] shrink-0 items-center border-b border-border bg-sidebar pr-2.5", desktop && "select-none", lights ? "pl-[86px]" : "pl-5")}
    >
      <div className="flex min-w-0 flex-1 items-center">
        <OtterMark size={20} title="Otterflo" />
      </div>
      <CommandSearch />
      <div className="flex min-w-0 flex-1 items-center justify-end">
        <LayoutControls />
      </div>
    </header>
  );
}

function CommandSearch() {
  const palette = useCommandPalette();
  const platform = useKbdPlatform();
  return (
    <button
      type="button"
      onClick={() => palette.open()}
      aria-keyshortcuts={platform === "mac" ? "Meta+K" : "Control+K"}
      className="flex h-7 w-[440px] max-w-[36vw] shrink items-center justify-center gap-2 rounded-md border border-border bg-background px-3 text-sm text-muted-foreground transition-colors outline-none hover:border-border-focus focus-visible:border-border-focus"
    >
      <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">Search files, chats and people</span>
      <span aria-hidden className="text-2xs font-medium">
        {formatShortcut("mod+k", platform)}
      </span>
    </button>
  );
}
