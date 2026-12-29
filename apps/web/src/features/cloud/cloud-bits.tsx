import type { ComponentProps, ReactNode } from "react";
import { Badge } from "@otterflo/ui/components/badge";
import { Button } from "@otterflo/ui/components/button";
import { OtterLogo } from "@otterflo/ui/components/otter-face";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag, type TagTone } from "@otterflo/ui/components/tag";
import {
  AlertCircleIcon,
  ArrowDataTransferHorizontalIcon,
  ArrowUpRight01Icon,
  CircleArrowUp01Icon,
  CloudIcon,
  ConnectIcon,
  Copy01Icon,
  DatabaseIcon,
  Folder01Icon,
  GitBranchIcon,
  HugeiconsIcon,
  Key01Icon,
  SquareLock01Icon,
  Message01Icon,
  SparklesIcon,
  Unlink04Icon,
  ViewOffSlashIcon,
  WifiDisconnected01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ProviderTile } from "@/features/plugins/provider-tile";
import type { Banner, BannerAction, BannerTone } from "./format";
import type { CloudServiceName } from "./types";

/*
 * Small parts Settings › Otterflo Cloud's screens share (W126 to W135b): the cloud's tile, each
 * service's tile, a status, a command to copy, the parts of its pictures, and the banner of W131.
 */

const SERVICE_ICON: Record<Exclude<CloudServiceName, "github">, IconSvgElement> = { plugins: ConnectIcon, models: SparklesIcon, storage: DatabaseIcon };

/** Otterflo Cloud's mark: the cloud on the main color, or muted on gray when not linked. */
export function CloudTile({ size = 40, muted = false, className }: { size?: 26 | 28 | 32 | 36 | 40 | 48; muted?: boolean; className?: string }) {
  const icon = size >= 48 ? 26 : size >= 40 ? 22 : size >= 36 ? 20 : size >= 32 ? 18 : size >= 28 ? 16 : 15;
  const radius = size >= 48 ? "rounded-xl" : size >= 36 ? "rounded-lg" : size >= 32 ? "rounded-md" : "rounded-[7px]";
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center justify-center", radius, muted ? "bg-chip text-chip-foreground" : "bg-primary text-primary-foreground", className)} style={{ width: size, height: size }}>
      <HugeiconsIcon icon={CloudIcon} strokeWidth={1.6} style={{ width: icon, height: icon }} />
    </span>
  );
}

/** A service's tile: its icon on the tint (muted when off), GitHub's mark on black. */
export function ServiceTile({ service, size = 32, muted = false }: { service: CloudServiceName; size?: 26 | 32 | 48; muted?: boolean }) {
  if (service === "github") {
    const radius = size >= 48 ? 12 : size >= 32 ? 8 : 7;
    return <ProviderTile provider="github" name="GitHub" size={size} style={{ borderRadius: radius }} />;
  }
  const icon = size >= 48 ? 24 : size >= 32 ? 18 : 15;
  const radius = size >= 48 ? "rounded-xl" : size >= 32 ? "rounded-md" : "rounded-[7px]";
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center justify-center", radius, muted ? "bg-chip text-chip-foreground" : "bg-tint text-tint-foreground")} style={{ width: size, height: size }}>
      <HugeiconsIcon icon={SERVICE_ICON[service]} strokeWidth={1.6} style={{ width: icon, height: icon }} />
    </span>
  );
}

/** This server: the logo with a line around it. */
export function ServerTile({ size = 48, badge }: { size?: 48; badge?: ReactNode }) {
  return (
    <span aria-hidden className="relative flex shrink-0 items-center justify-center rounded-xl border border-line-raised bg-field" style={{ width: size, height: size }}>
      <OtterLogo size={30} />
      {badge ? <span className="absolute -top-1.75 -right-1.75">{badge}</span> : null}
    </span>
  );
}

const TONES: Record<"success" | "warning" | "destructive" | "muted", TagTone> = { success: "green", warning: "amber", destructive: "red", muted: "gray" };

/** How the link, a service, a plan or an invoice stands. `warning` is for what waits for the person reading. */
export function StatusTag({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return <Tag tone={TONES[tone]}>{children}</Tag>;
}

/** "Self-hosted · otterflo.acme.example" at the header's right. */
export function ServerPill({ host }: { host: string }) {
  return (
    <Badge variant="secondary" className="max-w-full">
      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="4" y="4" width="16" height="7" rx="2" />
        <rect x="4" y="13" width="16" height="7" rx="2" />
      </svg>
      <span className="truncate">Self-hosted · {host}</span>
    </Badge>
  );
}

/** For a member, who only reads (W130). */
export function ViewOnlyTag() {
  return (
    <Tag tone="gray" icon={SquareLock01Icon}>
      View only
    </Tag>
  );
}

/** ↗ after a link or a button that opens app.otterflo.com or the docs. */
export function OutMark({ className }: { className?: string }) {
  return <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden data-icon="inline-end" className={cn("size-3", className)} />;
}

/** A blue text link that opens another tab: "What leaves your server ↗". */
export function OutLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn("flex shrink-0 items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline", className)}>
      {children}
      <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden className="size-2.75" />
    </a>
  );
}

/** A picture of how things hang together: marks and arrows side by side, and in a page under 620px one under the other. */
export function Diagram({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div aria-hidden className={cn("flex items-start justify-center gap-4 px-5 pt-6 pb-5 @max-[620px]/page:flex-col @max-[620px]/page:gap-1 @max-[620px]/page:py-5", className)}>
      {children}
    </div>
  );
}

/** One thing of a `Diagram`: its 48px mark, its name on one line and a small line that wraps. */
export function DiagramMark({ mark, name, line }: { mark: ReactNode; name: string; line: ReactNode }) {
  return (
    <span className="flex max-w-[200px] flex-col items-center gap-2 text-center @max-[620px]/page:max-w-full @max-[620px]/page:flex-row @max-[620px]/page:gap-3.5 @max-[620px]/page:text-left">
      {mark}
      <span className="flex min-w-0 flex-col">
        <span className="text-xs font-medium whitespace-nowrap text-foreground">{name}</span>
        <span className="text-2xs wrap-anywhere text-muted-foreground">{line}</span>
      </span>
    </span>
  );
}

/** A long arrow between two marks, with its words under it. `above` stands on it. */
export function DiagramArrow({ width = 72, label, both = false, above }: { width?: number; label?: string; both?: boolean; above?: ReactNode }) {
  return (
    <span aria-hidden className="flex shrink-0 flex-col items-center gap-1 @max-[620px]/page:flex-row @max-[620px]/page:gap-2">
      {above ?? <span className="h-5 shrink-0 @max-[620px]/page:hidden" />}
      <svg width={width} height="12" viewBox={`0 0 ${width} 12`} fill="none" stroke="var(--line-number)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="@max-[620px]/page:hidden">
        <path d={`${both ? "M6 2L2 6L6 10" : ""}M2 6H${width - 4}M${width - 8} 2L${width - 4} 6L${width - 8} 10`} />
      </svg>
      {/* The same arrow between two marks that stand one under the other, in the middle of their column. */}
      <svg width="12" height="26" viewBox="0 0 12 26" fill="none" stroke="var(--line-number)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="-order-1 mx-4.5 hidden shrink-0 @max-[620px]/page:block">
        <path d={`${both ? "M2 6L6 2L10 6" : ""}M6 2V22M2 18L6 22L10 18`} />
      </svg>
      {label ? <span className="text-2xs whitespace-nowrap text-muted-foreground">{label}</span> : <span className="h-3.5 shrink-0 @max-[620px]/page:hidden" />}
    </span>
  );
}

/** A command to run on the server, in mono, with Copy. */
export function CommandBox({ command, size = "md", className }: { command: string; size?: "sm" | "md"; className?: string }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2 rounded-md py-1 pr-1", size === "sm" ? "min-h-8 border border-line-raised bg-field pl-2.5" : "min-h-9 bg-muted pl-3", className)}>
      <code className="min-w-0 flex-1 font-mono text-xs wrap-anywhere text-foreground">{command}</code>
      <Button
        variant={size === "sm" ? "ghost" : "outline"}
        size="sm"
        className={cn(size === "sm" && "text-muted-foreground")}
        onClick={() => {
          void navigator.clipboard
            .writeText(command)
            .then(() => toast.success("Copied"))
            .catch(() => toast.error("Couldn't copy. Select the text instead."));
        }}
      >
        <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" />
        Copy
      </Button>
    </div>
  );
}

/** W126's "What goes to the cloud" chip. */
export function SendsChip({ icon, children }: { icon: "folder" | "arrows" | "chat" | "branch" | "lock"; children: ReactNode }) {
  const glyph = { folder: Folder01Icon, arrows: ArrowDataTransferHorizontalIcon, chat: Message01Icon, branch: GitBranchIcon, lock: SquareLock01Icon }[icon];
  return (
    <span className="flex min-h-5.5 items-center gap-1.25 rounded-sm bg-chip px-1.75 text-xs text-chip-foreground">
      <HugeiconsIcon icon={glyph} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
      {children}
    </span>
  );
}

/** "👁 Never stored". */
export function NeverStored() {
  return (
    <span className="flex min-h-5.5 items-center gap-1 px-0.5 text-xs text-muted-foreground">
      <HugeiconsIcon icon={ViewOffSlashIcon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
      Never stored
    </span>
  );
}

// W131's banner --------------------------------------------------------------------------------

const BANNER_ICONS: Record<Banner["icon"], IconSvgElement | null> = {
  unlink: Unlink04Icon,
  key: Key01Icon,
  "wifi-off": WifiDisconnected01Icon,
  progress: null,
  alert: AlertCircleIcon,
  upgrade: CircleArrowUp01Icon,
  "key-warning": Key01Icon,
  "alert-red": AlertCircleIcon,
};

/**
 * A line of news over a page: its icon in the color of what it says, a title and a gray line, and its
 * buttons at the right. `warning` is for what waits for the person reading.
 */
export function NoticeCard({
  tone,
  icon,
  title,
  line,
  action,
  ...props
}: Omit<ComponentProps<"div">, "title"> & { tone: BannerTone; icon: ReactNode; title: string; line: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-line-raised bg-card px-5 py-3.5" {...props}>
      <div className="flex min-w-0 flex-[1_1_280px] items-center gap-3.5">
        <span
          aria-hidden
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-md [&>svg]:size-4.5",
            tone === "destructive" ? "bg-tag-red text-tag-red-foreground" : tone === "warning" ? "bg-tag-amber text-tag-amber-foreground" : "bg-chip text-chip-foreground",
          )}
        >
          {icon}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-px">
          <p className="text-sm font-medium text-foreground">{title}</p>
          <p className="text-xs text-muted-foreground">{line}</p>
        </div>
      </div>
      {action ? <div className="flex min-w-0 flex-wrap items-center gap-2">{action}</div> : null}
    </div>
  );
}

/** One of W131's banners. */
export function BannerCard({ banner, onAction }: { banner: Banner; onAction: (action: BannerAction) => void }) {
  const icon = BANNER_ICONS[banner.icon];
  return (
    <NoticeCard
      role={banner.tone === "destructive" ? "alert" : "status"}
      tone={banner.tone}
      icon={
        icon ? (
          <HugeiconsIcon icon={icon} strokeWidth={1.6} />
        ) : (
          <svg viewBox="0 0 24 24" fill="none" strokeWidth="2.4" strokeLinecap="round">
            <circle cx="12" cy="12" r="8.5" stroke="var(--meter-track)" />
            <path d="M12 3.5A8.5 8.5 0 1 1 3.92 9.37" stroke="var(--primary)" />
          </svg>
        )
      }
      title={banner.title}
      line={banner.line}
      action={banner.actions.length ? banner.actions.map((action) => <BannerButton key={action.kind} action={action} onClick={() => onAction(action)} />) : null}
    />
  );
}

const BANNER_BUTTONS: Record<BannerAction["kind"], string> = { paste: "Paste a key", link: "Link again", check: "Check again", plan: "Change plan", update: "How to update", backup: "Back it up" };

function BannerButton({ action, onClick }: { action: BannerAction; onClick: () => void }) {
  const primary = action.kind === "plan" && action.primary;
  return (
    <Button variant={action.kind === "paste" ? "ghost" : primary ? "default" : "outline"} onClick={onClick}>
      {BANNER_BUTTONS[action.kind]}
      {action.kind === "plan" || action.kind === "update" ? <OutMark className={primary ? undefined : "text-muted-foreground"} /> : null}
    </Button>
  );
}
