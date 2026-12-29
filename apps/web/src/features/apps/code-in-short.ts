import { openCount, type CodeChange, type CodeChanges } from "@/features/code/list";
import { unreadWords, type Repos } from "@/features/code/repos";
import { at, type Target } from "@/lib/links";

export interface CodeInShort {
  /** "3 open changes", or "Not connected". Null for nothing open, and while nobody knows. */
  line: string | null;
  /** The list with the same number, or Code's own start while there is none. */
  target: Target;
  /** In the picture's place, when there is no open change to show. */
  quiet: string | null;
}

/** What the list of open changes knows: the rows, and undefined for all of it until it was read. */
export interface OpenChanges {
  rows: readonly CodeChange[];
  counts: CodeChanges["counts"];
  unread: CodeChanges["unread"];
}

/** Code on the page Apps: how many changes are open in the repositories the person can open, or why there are none to show. */
export function codeInShort({ repos, nothing }: Pick<Repos, "repos" | "nothing">, open: OpenChanges | undefined): CodeInShort {
  const start = { line: null, target: at.code(), quiet: null };
  // In the words of Code's own page.
  if (nothing === "not_set_up") return { ...start, quiet: "GitHub isn't set up on this server" };
  if (nothing) return { ...start, line: nothing === "not_connected" ? "Not connected" : null, quiet: "No code here yet" };
  if (!open) return start;
  const count = openCount(open.counts);
  if (count && open.rows.length > 0) return { line: `${count} open ${count === "1" ? "change" : "changes"}`, target: at.changes("open"), quiet: null };
  if (repos.length === 0) return start;
  // Where GitHub could be asked about none of them, nobody knows whether something is open. Then it says why, like the list.
  const reasons = repos.map(({ id }) => open.unread.find(({ mountId }) => mountId === id)?.reason);
  return { ...start, quiet: reasons[0] && reasons.every(Boolean) ? unreadWords(repos[0]!, reasons[0]) : "No open changes" };
}
