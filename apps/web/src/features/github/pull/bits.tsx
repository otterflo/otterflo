import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { CancelCircleIcon, CheckmarkCircle02Icon, Clock01Icon, GithubIcon, HugeiconsIcon, Loading03Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { initials } from "@/lib/api/use-workspace";
import { personColor } from "@/lib/live/colors";
import { appAllowed, errorText } from "./api";
import { colorIndex, personName } from "./format";
import type { PullPerson } from "./types";

/*
 * Small parts the pull request page repeats: faces, status marks, and the line a refused write
 * shows (with "… through Otterflo's app" when the app may do it instead).
 */

/** An agent's logo for its comments, else the person's GitHub picture, else their initials on their color. */
export function PersonFace({ person, size = 22, className }: { person: PullPerson | null | undefined; size?: 16 | 20 | 22; className?: string }) {
  if (person?.kind === "agent") return <AgentFace agent={person.agent} size={size} className={className} />;
  const name = personName(person);
  const box = size === 16 ? "size-4" : size === 20 ? "size-5" : "size-[22px]";
  if (person?.avatarUrl) {
    return <img src={person.avatarUrl} alt="" width={size} height={size} draggable={false} className={cn("shrink-0 rounded-full object-cover", box, className)} />;
  }
  return (
    <span
      aria-hidden
      className={cn("flex shrink-0 items-center justify-center rounded-full font-semibold text-white", box, size === 22 ? "text-[9px] leading-[10px]" : "text-[8px] leading-[10px]", className)}
      style={{ backgroundColor: personColor(colorIndex(person?.login ?? name)) }}
    >
      {initials(name)}
    </span>
  );
}

/** An agent's tile: Otterflo's own, or the agent's logo. */
export function AgentFace({ agent, size = 22, className }: { agent: { id: string; name?: string } | null | undefined; size?: number; className?: string }) {
  const id = agent?.id ?? "otterflo";
  return <AgentLogo agent={{ id, logo: id }} size={size} className={className} />;
}

/** A check or a status line: passed, failed or still running. */
export function StateMark({ state, size = 16, className }: { state: "ok" | "fail" | "pending" | "running"; size?: 14 | 16; className?: string }) {
  const icon = state === "ok" ? CheckmarkCircle02Icon : state === "fail" ? CancelCircleIcon : state === "running" ? Loading03Icon : Clock01Icon;
  const tone = state === "ok" ? "text-success" : state === "fail" ? "text-destructive" : state === "running" ? "text-muted-foreground" : "text-warning";
  return (
    <HugeiconsIcon
      icon={icon}
      strokeWidth={1.8}
      aria-hidden
      className={cn("shrink-0", size === 14 ? "size-3.5" : "size-4", tone, state === "running" && "animate-spin", className)}
    />
  );
}

/** GitHub's mark beside text. */
export function GithubMark({ className }: { className?: string }) {
  return <HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} aria-hidden className={cn("size-3.5 shrink-0", className)} />;
}

/**
 * A write that failed: the API's words, and when Otterflo's app may do it instead
 * (`details.appAllowed`), a button to send it again that way.
 */
export function WriteError({ error, action, onThroughApp, className }: { error: unknown; action: string; onThroughApp?: () => void; className?: string }) {
  if (!error) return null;
  const offer = onThroughApp && appAllowed(error);
  return (
    <div role="alert" className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-destructive", className)}>
      <span className="min-w-0">{errorText(error)}</span>
      {offer ? (
        <Button variant="outline" size="sm" onClick={onThroughApp}>
          {action} through Otterflo's app
        </Button>
      ) : null}
    </div>
  );
}

/** A section title in the right rail: "Checks", "Reviewers", "Linked task". */
export function RailTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex h-7 shrink-0 items-center justify-between">
      <h3 className="text-xs font-semibold text-foreground">{children}</h3>
      {aside ? <span className="text-[12px] leading-4 text-muted-foreground">{aside}</span> : null}
    </div>
  );
}
