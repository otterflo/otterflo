import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Book02Icon,
  Bug02Icon,
  BubbleChatIcon,
  CustomerSupportIcon,
  GithubIcon,
  HelpCircleIcon,
  HugeiconsIcon,
  KeyboardIcon,
  LaptopIcon,
  LinkSquare02Icon,
  SparklesIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { formatShortcut, matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { guideUrl } from "@/lib/guide";
import { MAC_APP_NEEDS_SHORT } from "@/features/desktop/mac-app";
import { useMacAppOffer } from "@/features/desktop/get-mac-app";

/*
 * The ? at the bottom of the activity bar (Paper "Web app · Account and help", W76): keyboard
 * shortcuts, links out (the user guide, and the Mac app in a browser), and the app's version.
 */

const REPOSITORY = "https://github.com/otterflo/otterflo";

/**
 * Where the help links go. Each can be set at build time (`VITE_HELP_*`); the defaults point at
 * the open-source repository, Docs at its user guide (`docs/guide`, lib/guide.ts). Contact support
 * shows only when `VITE_HELP_SUPPORT_URL` is set.
 */
export function helpLinks(env: Record<string, string | undefined>) {
  const url = (value: string | undefined, fallback: string | null) => value?.trim() || fallback;
  return {
    docs: url(env.VITE_HELP_DOCS_URL, guideUrl()),
    changelog: url(env.VITE_HELP_CHANGELOG_URL, `${REPOSITORY}/releases`),
    feedback: url(env.VITE_HELP_FEEDBACK_URL, `${REPOSITORY}/discussions`),
    bug: url(env.VITE_HELP_BUG_URL, `${REPOSITORY}/issues/new`),
    repository: url(env.VITE_HELP_REPOSITORY_URL, REPOSITORY),
    support: url(env.VITE_HELP_SUPPORT_URL, null),
  };
}

/** "Otterflo 0.14.2", or "Development build" while running the dev server. */
export function versionLabel(version: string | undefined, dev: boolean): string {
  if (dev || !version || version === "0.0.0") return "Development build";
  return `Otterflo ${version}`;
}

const SHORTCUTS_KEY = "mod+/";

export function HelpMenu() {
  const platform = useKbdPlatform();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const links = helpLinks(import.meta.env as Record<string, string | undefined>);
  // In a browser: the Mac app (features/desktop/mac-app.ts). The app itself has it already.
  const macApp = useMacAppOffer();
  const version = versionLabel(typeof __OTTERFLO_VERSION__ === "string" ? __OTTERFLO_VERSION__ : undefined, import.meta.env.DEV);

  // ⌘/ opens the shortcuts from anywhere.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matchesShortcut(event, SHORTCUTS_KEY)) return;
      event.preventDefault();
      setShortcutsOpen((open) => !open);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                aria-label="Help"
                className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent focus-visible:text-foreground aria-expanded:bg-sidebar-accent aria-expanded:text-foreground"
              />
            }
          >
            <HugeiconsIcon icon={HelpCircleIcon} strokeWidth={1.5} aria-hidden className="size-6" />
          </TooltipTrigger>
          <TooltipContent side="right">Help</TooltipContent>
        </Tooltip>
        <DropdownMenuContent side="right" align="end" sideOffset={8} className="w-64">
          <DropdownMenuItem onClick={() => setShortcutsOpen(true)}>
            <HugeiconsIcon icon={KeyboardIcon} strokeWidth={1.5} />
            Keyboard shortcuts
            <DropdownMenuShortcut>{formatShortcut(SHORTCUTS_KEY, platform)}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <LinkItem icon={Book02Icon} href={links.docs} label="Docs" />
          <LinkItem icon={SparklesIcon} href={links.changelog} label="What's new" />
          <LinkItem icon={LaptopIcon} href={macApp?.url ?? null} label="Get the Mac app" hint={MAC_APP_NEEDS_SHORT} />
          <DropdownMenuSeparator />
          <LinkItem icon={BubbleChatIcon} href={links.feedback} label="Send feedback" />
          <LinkItem icon={Bug02Icon} href={links.bug} label="Report a bug" />
          <DropdownMenuSeparator />
          <LinkItem icon={GithubIcon} href={links.repository} label="GitHub" hint="Open source" />
          <LinkItem icon={CustomerSupportIcon} href={links.support} label="Contact support" />
          <div className="px-1.5 pt-1.5 pb-1 text-xs text-muted-foreground">{version}</div>
        </DropdownMenuContent>
      </DropdownMenu>
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </>
  );
}

function LinkItem({ icon, href, label, hint }: { icon: IconSvgElement; href: string | null; label: string; hint?: string }) {
  if (!href) return null;
  return (
    <DropdownMenuItem render={<a href={href} target="_blank" rel="noopener noreferrer" />}>
      <HugeiconsIcon icon={icon} strokeWidth={1.5} />
      <span className="flex-1">{label}</span>
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      <HugeiconsIcon icon={LinkSquare02Icon} strokeWidth={1.5} aria-hidden className="size-3.5 text-muted-foreground" />
    </DropdownMenuItem>
  );
}

const SECTIONS: ReadonlyArray<{ title: string; keys: ReadonlyArray<readonly [string, string]> }> = [
  {
    title: "Anywhere",
    keys: [
      ["Search files, chats and people", "mod+k"],
      ["Settings", "mod+,"],
      ["Show or hide the side panel", "mod+b"],
      ["Keyboard shortcuts", SHORTCUTS_KEY],
    ],
  },
  {
    title: "Chats and approvals",
    keys: [
      ["Stop the agent", "mod+."],
      ["Allow once", "mod+enter"],
      ["Always allow", "alt+mod+enter"],
      ["Deny", "mod+backspace"],
    ],
  },
  {
    title: "Files",
    keys: [
      ["Save now", "mod+s"],
      ["Raw Markdown", "shift+mod+m"],
    ],
  },
];

/** Every screen's own keys are on its keyboard button (the doc and table keys cards). */
function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const platform = useKbdPlatform();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md gap-3">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {SECTIONS.map((section) => (
            <section key={section.title} className="flex flex-col">
              <h3 className="flex h-6.5 items-center text-xs font-medium text-muted-foreground">{section.title}</h3>
              {section.keys.map(([label, keys]) => (
                <div key={label} className="flex h-7.5 items-center gap-2">
                  <span className="flex-1 text-sm text-foreground">{label}</span>
                  <Kbd keys={keys} />
                </div>
              ))}
            </section>
          ))}
          {platform === "mac" ? (
            <section className="flex flex-col">
              <h3 className="flex h-6.5 items-center text-xs font-medium text-muted-foreground">Workspaces</h3>
              <div className="flex h-7.5 items-center gap-2">
                <span className="flex-1 text-sm text-foreground">Switch to workspace 1–9</span>
                <Kbd>⌃1–9</Kbd>
              </div>
            </section>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
