import { Button } from "@otterflo/ui/components/button";
import { Face } from "@otterflo/ui/components/face";
import { GithubIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { appAllowed, errorText } from "./api";
import { personName } from "./format";
import type { PullPerson } from "./types";

/*
 * Small parts a pull request's page repeats: faces, GitHub's mark, and the line a refused write shows
 * (with "… through Otterflo's app" when the app may do it instead).
 */

/** Whoever did something on GitHub, beside their name: an agent's face, their picture there, or their initials. */
export function PersonFace({ person, size = 22, className }: { person: PullPerson | null | undefined; size?: 20 | 22; className?: string }) {
  const look = { size, className, "aria-hidden": true } as const;
  if (person?.kind === "agent") return <Face agent={{ harness: person.agent?.id ?? "otterflo", name: person.agent?.name ?? "Otterflo" }} {...look} />;
  return <Face name={personName(person)} picture={person?.avatarUrl} {...look} />;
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
