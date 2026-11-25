import type { Me } from "@/lib/api/types";
import { at, legacyTarget, pathIn, withWorkspaceSlug } from "@/lib/links";
import type { WorkspaceAddress } from "./api";
import type { WorkspaceGate } from "./gate";
import { homeWorkspace } from "./last-workspace";

/*
 * Where an address goes (contracts/web-addresses.md, "Global pages" and "Redirects"), as plain
 * decisions the router acts on: go somewhere else, show the picker, or open a workspace.
 */

export type Decision<T = never> = { go: string } | { pick: string } | T;

/**
 * `/` and old links without `/w/`: the same page in the last workspace this browser used (or the
 * only one); with none known, the picker, which then opens that page. Null: not an old link.
 */
export function homeDecision(me: Me, pathname: string, searchStr: string, remembered?: string | null): Decision<null> {
  const rest = legacyTarget(pathname, searchStr);
  if (rest === null) return null;
  const home = homeWorkspace(me, remembered);
  if (home) return { go: `${pathIn(home.slug, at.home())}${rest}` };
  return { pick: rest };
}

/**
 * `/w/{slug}`: a workspace the person is in opens; capitals and old slugs go to the current
 * address; one they aren't in, or no workspace at all, shows W89 or W89c. `resolve` asks the API
 * (null: no workspace has or had the slug); `refresh` reads `me` afresh after it says they're in.
 */
export async function workspaceDecision(
  me: Me,
  slug: string,
  href: string,
  resolve: (slug: string) => Promise<WorkspaceAddress | null>,
  refresh: () => Promise<Me | null>,
): Promise<Decision<WorkspaceGate>> {
  const lower = slug.toLowerCase();
  if (lower !== slug) return { go: withWorkspaceSlug(href, lower) };
  const mine = me.workspaces.find((workspace) => workspace.slug === slug);
  if (mine) return { kind: "member", workspaceId: mine.id };

  const address = await resolve(slug);
  if (!address) return { kind: "missing", slug };
  if (address.currentSlug !== slug) return { go: withWorkspaceSlug(href, address.currentSlug) };
  if (address.member && address.workspace) {
    // Joined, or renamed, since `me` was read.
    const fresh = await refresh();
    const found = fresh?.workspaces.find((workspace) => workspace.id === address.workspace!.id);
    if (found) return found.slug === slug ? { kind: "member", workspaceId: found.id } : { go: withWorkspaceSlug(href, found.slug) };
  }
  return { kind: "outsider", address };
}
