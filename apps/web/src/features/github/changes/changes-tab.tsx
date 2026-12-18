import { ChangesPanel } from "./changes-panel";

/**
 * A turn's changes in one repo, beside the chat (G1's panel, contracts/git-changes.md, "Web
 * surfaces"): This turn, Whole branch and Commits, drawn with DiffView, and Undo this turn. The
 * editor panel loads it for a `changes:<runId>:<turn>:<mountId>` tab (features/files/page-tabs.ts).
 */
export function ChangesTab({ runId, turn, mountId }: { runId: string; turn: number; mountId: string }) {
  return <ChangesPanel key={`${runId}:${turn}:${mountId}`} runId={runId} turn={turn} mountId={mountId} />;
}
