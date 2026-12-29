import type { Me } from "@/lib/api/types";

/** An invitation, or a workspace somebody can ask to join: pages for people who have no workspace of their own. */
export type HeadedFor = { kind: "invitation" } | { kind: "workspace"; slug: string };

/** What a path is of these two, for somebody who has to sign in or up before it opens. Null: they need a workspace for it. */
export function headedFor(path: string | undefined): HeadedFor | null {
  const [, page, name] = /^\/(invite|w)\/([^/?#]+)/.exec(path ?? "") ?? [];
  if (!name) return null;
  return page === "invite" ? { kind: "invitation" } : { kind: "workspace", slug: name };
}

/** Where a page to sign in or up sends somebody who is signed in: on to where they were headed, or to a new workspace. */
export function afterSignIn(me: Pick<Me, "workspaces">, redirect: string | undefined): string {
  if (me.workspaces.length === 0 && !headedFor(redirect)) return "/onboarding";
  return redirect ?? "/";
}
