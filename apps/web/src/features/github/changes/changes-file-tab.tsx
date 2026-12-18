import { useQuery } from "@tanstack/react-query";
import { FileTab } from "@otterflo/ui/components/file-tabs";
import { parseChangesTab } from "@/features/files/page-tabs";
import { repoName } from "../format";
import { runChangesQuery } from "./api";

/** A `changes:` tab in the editor's tab bar (features/files/page-tabs.ts): "Changes · api", once the run's repos are read. */
export function ChangesFileTab({
  id,
  active,
  preview = false,
  onKeep,
  onSelect,
  onClose,
}: {
  id: string;
  active: boolean;
  /** The preview tab (italic, the next single click in a tree replaces it). */
  preview?: boolean;
  /** Double-click: the tab sticks. */
  onKeep?: () => void;
  onSelect: () => void;
  onClose: () => void;
}) {
  const parsed = parseChangesTab(id);
  const run = useQuery({ ...runChangesQuery(parsed?.runId ?? ""), enabled: Boolean(parsed) });
  const repo = run.data?.turns.find((turn) => turn.turn === parsed?.turn)?.repos.find((each) => each.mountId === parsed?.mountId)?.repo;
  const label = repo ? `Changes · ${repoName(repo)}` : "Changes";
  return <FileTab active={active} preview={preview} onDoubleClick={onKeep} label={label} onSelect={onSelect} onClose={onClose} closeLabel={`Close ${label}`} />;
}
