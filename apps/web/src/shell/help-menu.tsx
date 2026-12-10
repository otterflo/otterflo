import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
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
import { cn } from "@otterflo/ui/lib/utils";
import { guideUrl } from "@/lib/guide";
import { DesktopAppDownloadItems, useDesktopAppOffer } from "@/features/desktop/get-mac-app";
import { cloudLinkQuery } from "@/features/cloud/api";
import type { FeedbackKind } from "@/features/feedback/api";
import { FeedbackDialog } from "@/features/feedback/feedback-dialog";
import { DICTATION_SHORTCUT } from "@/features/chats/dictation/keys";

/*
 * The ? (Paper "Web app · Account and help", W76), at the right of the footer row, or at
 * the bottom of the activity bar while the side panel is hidden: keyboard shortcuts, links out
 * (the user guide, and the desktop app for the browser's OS), and the app's version. No dot on
 * it: the app has no "something new for you" signal yet.
 */

const REPOSITORY = "https://github.com/otterflo/otterflo";

/**
 * Where the help links go. Each can be set at build time (`VITE_HELP_*`); the defaults point at
 * the open-source repository, Docs at its user guide (`docs/guide`, lib/guide.ts). Contact support
 * shows only when `VITE_HELP_SUPPORT_URL` is set. On hosted Otterflo, feedback, bugs and support use
 * the in-app form instead (`helpActions`).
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

/** What Send feedback, Report a bug and Contact support do: a link out, the in-app form (hosted Otterflo), or nothing. */
export type HelpAction = { kind: "link"; href: string } | { kind: "form" } | null;

/**
 * On hosted Otterflo the three open the private form (contracts/product-api.md, "Feedback (hosted)"), so nothing
 * lands in the public repository; a self-hosted server keeps its links, and Contact support only when it has one.
 */
export function helpActions(links: ReturnType<typeof helpLinks>, hosted: boolean): Record<FeedbackKind, HelpAction> {
  if (hosted) return { feedback: { kind: "form" }, bug: { kind: "form" }, support: { kind: "form" } };
  const link = (href: string | null): HelpAction => (href ? { kind: "link", href } : null);
  return { feedback: link(links.feedback), bug: link(links.bug), support: link(links.support) };
}

/** "Otterflo 0.14.2", or "Development build" while running the dev server. */
export function versionLabel(version: string | undefined, dev: boolean): string {
  if (dev || !version || version === "0.0.0") return "Development build";
  return `Otterflo ${version}`;
}

const SHORTCUTS_KEY = "mod+/";

export function HelpMenu({ place = "bar" }: { place?: "bar" | "footer" }) {
  const platform = useKbdPlatform();
  const footer = place === "footer";
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [form, setForm] = useState<{ open: boolean; kind: FeedbackKind }>({ open: false, kind: "feedback" });
  const links = helpLinks(import.meta.env as Record<string, string | undefined>);
  // In a browser: the desktop app for its OS (features/desktop/mac-app.ts). The app itself has it already.
  const desktopApp = useDesktopAppOffer();
  const hosted = useQuery(cloudLinkQuery()).data?.mode === "hosted";
  const actions = helpActions(links, hosted);
  const openForm = (kind: FeedbackKind) => setForm({ open: true, kind });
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
                className={cn(
                  "flex items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:bg-sidebar-accent focus-visible:text-foreground aria-expanded:bg-sidebar-accent aria-expanded:text-foreground",
                  "size-8",
                )}
              />
            }
          >
            <HugeiconsIcon icon={HelpCircleIcon} strokeWidth={1.5} aria-hidden className={footer ? "size-[18px]" : "size-6"} />
          </TooltipTrigger>
          <TooltipContent side={footer ? "top" : "right"}>Help</TooltipContent>
        </Tooltip>
        <DropdownMenuContent side={footer ? "top" : "right"} align="end" sideOffset={footer ? 6 : 8} className="w-64">
          <DropdownMenuItem onClick={() => setShortcutsOpen(true)}>
            <HugeiconsIcon icon={KeyboardIcon} strokeWidth={1.5} />
            Keyboard shortcuts
            <DropdownMenuShortcut>{formatShortcut(SHORTCUTS_KEY, platform)}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <LinkItem icon={Book02Icon} href={links.docs} label="Docs" />
          <LinkItem icon={SparklesIcon} href={links.changelog} label="What's new" />
          {desktopApp?.url ? (
            <LinkItem icon={LaptopIcon} href={desktopApp.url} label={desktopApp.label} hint={desktopApp.short} />
          ) : desktopApp ? (
            // Linux: its packages, each for its distributions.
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <HugeiconsIcon icon={LaptopIcon} strokeWidth={1.5} />
                {desktopApp.label}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-60">
                <DesktopAppDownloadItems offer={desktopApp} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          <DropdownMenuSeparator />
          <ActionItem icon={BubbleChatIcon} action={actions.feedback} label="Send feedback" onForm={() => openForm("feedback")} />
          <ActionItem icon={Bug02Icon} action={actions.bug} label="Report a bug" onForm={() => openForm("bug")} />
          <DropdownMenuSeparator />
          <LinkItem icon={GithubIcon} href={links.repository} label="GitHub" hint="Open source" />
          <ActionItem icon={CustomerSupportIcon} action={actions.support} label="Contact support" onForm={() => openForm("support")} />
          <div className="px-1.5 pt-1.5 pb-1 text-xs text-muted-foreground">{version}</div>
        </DropdownMenuContent>
      </DropdownMenu>
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      <FeedbackDialog open={form.open} kind={form.kind} onOpenChange={(open) => setForm((current) => ({ ...current, open }))} />
    </>
  );
}

function ActionItem({ icon, action, label, onForm }: { icon: IconSvgElement; action: HelpAction; label: string; onForm: () => void }) {
  if (!action) return null;
  if (action.kind === "link") return <LinkItem icon={icon} href={action.href} label={label} />;
  return (
    <DropdownMenuItem onClick={onForm}>
      <HugeiconsIcon icon={icon} strokeWidth={1.5} />
      {label}
    </DropdownMenuItem>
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
      ["Close the tab (chat or file)", "mod+w"],
      ["Next tab, previous tab", "ctrl+tab"],
      ["Keyboard shortcuts", SHORTCUTS_KEY],
    ],
  },
  {
    title: "Chats and approvals",
    keys: [
      ["Upload files to a message", "mod+u"],
      ["Stop the agent", "mod+."],
      ["Dictate, or stop dictating", DICTATION_SHORTCUT],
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
