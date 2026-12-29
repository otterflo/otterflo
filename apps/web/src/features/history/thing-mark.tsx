import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { FolderIcon } from "@/features/files/file-icon";
import { HomeFileMark } from "@/features/files/home/file-mark";
import type { ChangedThing, ChangeEntry } from "@/features/changes/change-entries";
import { ItemIcon } from "@/features/icons";

/** The icon of what a line is about: its own when it has one, else that of its kind. */
export function EntryMark({ entry }: { entry: ChangeEntry }) {
  if (entry.kind === "routine") return <ColorIcon name="routines" size={14} />;
  if (entry.kind === "repo") return <ItemIcon nodeId={entry.nodeId} size="xs" fallback={<ColorIcon name="repo" size={14} />} />;
  if (entry.things.length === 1) return <ThingMark thing={entry.things[0]!} />;
  return <ItemIcon nodeId={entry.folder?.id ?? null} size="xs" fallback={<FolderIcon className="size-3.5" />} />;
}

export function ThingMark({ thing }: { thing: ChangedThing }) {
  const { kind, nodeId, iconId } = thing;
  const mark = kind === "folder" ? <FolderIcon className="size-3.5" /> : <HomeFileMark file={{ ...thing, kind }} className="size-3.5" />;
  return <ItemIcon nodeId={iconId ?? nodeId} size="xs" fallback={mark} />;
}
