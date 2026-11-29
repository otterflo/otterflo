import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { toast } from "@otterflo/ui/components/sonner";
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
import type { Banner, BannerAction } from "./format";
import type { CloudServiceName } from "./types";

/*
 * Small parts Settings › Otterflo Cloud's screens share (W126 to W135b): the cloud's tile, each
 * service's tile, a status word, a pill, a command to copy, the arrows of the diagrams, and the
 * banner of W131.
 */

const SERVICE_ICON: Record<Exclude<CloudServiceName, "github">, IconSvgElement> = { plugins: ConnectIcon, models: SparklesIcon, storage: DatabaseIcon };

/** Otterflo Cloud's mark: the cloud in white on indigo, or muted on gray when not linked. */
export function CloudTile({ size = 40, muted = false, className }: { size?: 26 | 28 | 32 | 36 | 40 | 48; muted?: boolean; className?: string }) {
  const icon = size >= 48 ? 26 : size >= 40 ? 22 : size >= 36 ? 20 : size >= 32 ? 18 : size >= 28 ? 16 : 15;
  const radius = size >= 48 ? "rounded-xl" : size >= 36 ? "rounded-lg" : size >= 32 ? "rounded-md" : "rounded-[7px]";
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center justify-center", radius, muted ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground", className)} style={{ width: size, height: size }}>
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
    <span aria-hidden className={cn("flex shrink-0 items-center justify-center", radius, muted ? "bg-muted text-muted-foreground" : "bg-tint text-tint-foreground")} style={{ width: size, height: size }}>
      <HugeiconsIcon icon={SERVICE_ICON[service]} strokeWidth={1.6} style={{ width: icon, height: icon }} />
    </span>
  );
}

/** This server: the otter on white with a hairline. */
export function ServerTile({ size = 48, badge }: { size?: 48; badge?: ReactNode }) {
  return (
    <span aria-hidden className="relative flex shrink-0 items-center justify-center rounded-xl border border-border bg-background" style={{ width: size, height: size }}>
      <OtterMark size={20} />
      {badge ? <span className="absolute -top-1.75 -right-1.75">{badge}</span> : null}
    </span>
  );
}

/** "● Linked": a 6px dot and its word. */
export function StatusWord({ tone, children }: { tone: "success" | "warning" | "destructive" | "muted"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1.25 text-xs font-medium",
        tone === "success" ? "text-success" : tone === "warning" ? "text-warning" : tone === "destructive" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", tone === "success" ? "bg-success" : tone === "warning" ? "bg-warning" : tone === "destructive" ? "bg-destructive" : "bg-border-focus")}
      />
      {children}
    </span>
  );
}

/** A small label: "Team plan" on the tint, "From sign-in" and "In use" on gray. */
export function Pill({ tone = "muted", size = 20, children }: { tone?: "tint" | "muted"; size?: 18 | 20; children: ReactNode }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center rounded-[4px] px-1.5 text-2xs font-medium",
        size === 18 ? "h-4.5" : "h-5",
        tone === "tint" ? "bg-tint text-tint-foreground" : "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

/** "Self-hosted · otterflo.acme.example" at the header's right. */
export function ServerPill({ host }: { host: string }) {
  return (
    <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-xl bg-muted px-2 text-xs font-medium text-muted-foreground">
      <svg aria-hidden width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="4" y="4" width="16" height="7" rx="2" />
        <rect x="4" y="13" width="16" height="7" rx="2" />
      </svg>
      Self-hosted · {host}
    </span>
  );
}

/** "🔒 View only" (W130). */
export function ViewOnlyPill() {
  return (
    <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-xl bg-muted px-2 text-xs font-medium text-muted-foreground">
      <HugeiconsIcon icon={SquareLock01Icon} strokeWidth={2} aria-hidden className="size-3" />
      View only
    </span>
  );
}

/** ↗ after a link or a button that opens app.otterflo.com or the docs. */
export function OutMark({ className }: { className?: string }) {
  return <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden data-icon="inline-end" className={cn("size-3", className)} />;
}

/** An indigo text link that opens another tab: "What leaves your server ↗". */
export function OutLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn("flex shrink-0 items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline", className)}>
      {children}
      <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden className="size-2.75" />
    </a>
  );
}

/** A long arrow between two marks of a diagram, with its words under it. */
export function DiagramArrow({ width = 72, label, both = false, above }: { width?: number; label?: string; both?: boolean; above?: ReactNode }) {
  return (
    <span aria-hidden className="flex flex-col items-center gap-1">
      {above ?? <span className="h-5 shrink-0" />}
      <svg width={width} height="12" viewBox={`0 0 ${width} 12`} fill="none" stroke="var(--color-border-focus)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d={`${both ? "M6 2L2 6L6 10" : ""}M2 6H${width - 4}M${width - 8} 2L${width - 4} 6L${width - 8} 10`} />
      </svg>
      {label ? <span className="text-2xs text-muted-foreground">{label}</span> : <span className="h-3.5 shrink-0" />}
    </span>
  );
}

/** A command to run on the server, in mono, with Copy. */
export function CommandBox({ command, size = "md", className }: { command: string; size?: "sm" | "md"; className?: string }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2 rounded-sm border border-border bg-background pr-1 pl-2.5", size === "sm" ? "h-7.5" : "h-9.5 rounded-md bg-muted pl-3", className)}>
      <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">{command}</code>
      <Button
        variant={size === "sm" ? "ghost" : "outline"}
        size="sm"
        className={cn("h-6.5 shrink-0 gap-1.25 px-2 text-xs", size === "sm" && "h-5.5 px-1.5 text-muted-foreground")}
        onClick={() => {
          void navigator.clipboard
            .writeText(command)
            .then(() => toast.success("Copied"))
            .catch(() => toast.error("Couldn't copy. Select the text instead."));
        }}
      >
        <HugeiconsIcon icon={Copy01Icon} strokeWidth={2} data-icon="inline-start" className="size-3" />
        Copy
      </Button>
    </div>
  );
}

/** W126's "What goes to the cloud" chip. */
export function SendsChip({ icon, children }: { icon: "folder" | "arrows" | "chat" | "branch" | "lock"; children: ReactNode }) {
  const glyph = { folder: Folder01Icon, arrows: ArrowDataTransferHorizontalIcon, chat: Message01Icon, branch: GitBranchIcon, lock: SquareLock01Icon }[icon];
  return (
    <span className="flex h-5.5 items-center gap-1.25 rounded-sm bg-muted px-1.75 text-xs text-foreground">
      <HugeiconsIcon icon={glyph} strokeWidth={2} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      {children}
    </span>
  );
}

/** "👁 Never stored". */
export function NeverStored() {
  return (
    <span className="flex h-5.5 items-center gap-1 px-0.5 text-xs text-muted-foreground">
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

/** A banner: its icon, a title and a gray line, and its buttons at the right. */
export function BannerCard({ banner, onAction }: { banner: Banner; onAction: (action: BannerAction) => void }) {
  const icon = BANNER_ICONS[banner.icon];
  return (
    <div
      role={banner.tone === "destructive" ? "alert" : "status"}
      className={cn(
        "flex items-center gap-3 rounded-lg border py-3 pr-3 pl-4",
        banner.tone === "destructive" ? "border-destructive/20 bg-destructive/5" : banner.tone === "warning" ? "border-warning/25 bg-warning/6" : "border-border bg-background",
      )}
    >
      {icon ? (
        <HugeiconsIcon
          icon={icon}
          strokeWidth={1.7}
          aria-hidden
          className={cn("size-4.5 shrink-0", banner.tone === "destructive" ? "text-destructive" : banner.tone === "warning" || banner.icon === "key-warning" ? "text-warning" : "text-muted-foreground")}
        />
      ) : (
        <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" strokeWidth="2.4" strokeLinecap="round" className="shrink-0">
          <circle cx="12" cy="12" r="8.5" stroke="var(--color-border)" />
          <path d="M12 3.5A8.5 8.5 0 1 1 3.92 9.37" stroke="var(--color-warning)" />
        </svg>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <p className="text-sm font-medium text-foreground">{banner.title}</p>
        <p className="text-xs text-muted-foreground">{banner.line}</p>
      </div>
      {banner.actions.map((action) => (
        <BannerButton key={action.kind} action={action} onClick={() => onAction(action)} />
      ))}
    </div>
  );
}

function BannerButton({ action, onClick }: { action: BannerAction; onClick: () => void }) {
  switch (action.kind) {
    case "paste":
      return (
        <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2.5 text-sm" onClick={onClick}>
          Paste a key
        </Button>
      );
    case "link":
      return (
        <Button variant="outline" size="sm" className="h-7 shrink-0 px-2.5 text-sm" onClick={onClick}>
          Link again
        </Button>
      );
    case "check":
      return (
        <Button variant="outline" size="sm" className="h-7 shrink-0 px-2.5 text-sm" onClick={onClick}>
          Check again
        </Button>
      );
    case "plan":
      return (
        <Button variant={action.primary ? "default" : "outline"} size="sm" className="h-7 shrink-0 px-2.5 text-sm" onClick={onClick}>
          Change plan
          <OutMark className={action.primary ? undefined : "text-muted-foreground"} />
        </Button>
      );
    case "update":
      return (
        <Button variant="outline" size="sm" className="h-7 shrink-0 px-2.5 text-sm" onClick={onClick}>
          How to update
          <OutMark className="text-muted-foreground" />
        </Button>
      );
    case "backup":
      return (
        <Button variant="outline" size="sm" className="h-7 shrink-0 px-2.5 text-sm" onClick={onClick}>
          Back it up
        </Button>
      );
  }
}
