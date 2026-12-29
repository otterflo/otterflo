import { FileTime } from "@/features/files/editor/file-bar";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { lastDesignChange } from "../preview/preview-model";
import type { HistoryPane } from "./use-history-pane";

/** When a design, or a brand kit, changed last. It opens its History. */
export function DesignTime({ designId, history, onOpen }: { designId: string; history: HistoryPane; /** Right before: what is typed and not saved yet is part of it. */ onOpen?: () => void }) {
  const last = lastDesignChange(useTreeState(), designId);
  if (!last) return null;
  return (
    <FileTime
      node={{ updatedAt: last.at, updatedBy: last.by }}
      open={history.open}
      onOpen={() => {
        onOpen?.();
        history.toggle();
      }}
    />
  );
}
