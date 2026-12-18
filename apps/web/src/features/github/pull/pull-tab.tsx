import type { PullPageTab } from "@/features/files/page-tabs";

/**
 * A pull request's page in Home (G3, G4, contracts/pull-request-review.md, "The page"):
 * Conversation, Files, Checks and Commits. The editor panel loads it for a `pull:<mountId>:<number>`
 * tab (features/files/page-tabs.ts); `tab` and `path` come from its address (`…/pulls/318/files?path=`)
 * when the address is this pull request's, else Conversation.
 */
// stream R fills this in (specs/pull-request-review.md)
export function PullTab(_props: { mountId: string; number: number; tab: PullPageTab; path: string | null }) {
  return null;
}
