import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { SLUG_PATTERN } from "@/features/onboarding/workspace-form";
import { workspacesApi, type SlugProblem } from "./api";

/*
 * A workspace address checked as someone types it (W88c, W91c): the rules here at once, then the
 * API's answer (taken, reserved) a moment after they stop typing.
 */

export type SlugCheckState =
  | { kind: "same" }
  | { kind: "empty" }
  | { kind: "checking" }
  /** The API couldn't say (rate limited, offline): saving still checks. */
  | { kind: "unchecked" }
  | { kind: "available" }
  | { kind: "problem"; problem: SlugProblem };

/** The rules the API checks too (contracts/product-api.md, "Workspace addresses"), without asking it. */
export function localSlugProblem(slug: string): SlugProblem | null {
  return slug.length > 48 || !SLUG_PATTERN.test(slug) ? "invalid" : null;
}

/** What each problem says under the field (W88c). */
export function slugProblemText(problem: SlugProblem): string {
  switch (problem) {
    case "taken":
      return "Taken";
    case "reserved":
      return "Reserved";
    case "invalid":
      return "a–z, 0–9 and -";
  }
}

/** Typing into the field: lowercase as it goes, spaces left in to be flagged. */
export function typedSlug(value: string): string {
  return value.toLowerCase();
}

const DEBOUNCE_MS = 300;

/** The check for `slug`; `current` (the workspace's own slug) needs none. */
export function useSlugCheck(slug: string, options: { current?: string; workspaceId?: string } = {}): SlugCheckState {
  const [settled, setSettled] = useState(slug);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(slug), DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [slug]);
  const local = slug ? localSlugProblem(slug) : null;
  const ask = Boolean(slug) && !local && slug !== options.current && settled === slug;
  const check = useQuery({
    queryKey: ["workspace-addresses", "check", slug, options.workspaceId ?? null],
    queryFn: () => workspacesApi.check(slug, options.workspaceId),
    enabled: ask,
    staleTime: 30_000,
    retry: false,
  });
  if (!slug) return { kind: "empty" };
  if (slug === options.current) return { kind: "same" };
  if (local) return { kind: "problem", problem: local };
  if (check.isError) return { kind: "unchecked" };
  if (!ask || check.isPending || check.data?.slug !== slug) return { kind: "checking" };
  return check.data.available ? { kind: "available" } : { kind: "problem", problem: check.data.reason ?? "taken" };
}
