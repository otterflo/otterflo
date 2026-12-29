import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { fileRoleAt } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { ItemIcon } from "@/features/icons";
import type { SearchResult } from "./api";

/** A result's 16px mark, as its row in a list has it: the icon someone picked for it, else its kind's. */
export function ResultIcon({ result, className }: { result: SearchResult; className?: string }) {
  if (result.kind === "chat") return <ColorIcon name="chats" className={className} />;
  // A project's icon is on its folder.
  const nodeId = result.item === "project" ? (result.iconNode ?? null) : result.nodeId;
  return <ItemIcon nodeId={nodeId} className={className} fallback={<KindIcon result={result} className={className} />} />;
}

function KindIcon({ result, className }: { result: SearchResult; className?: string }) {
  if (result.kind === "task") return <ColorIcon name="tasks" className={className} />;
  const name = result.title ?? result.path?.split("/").pop() ?? "";
  // A project.md shows the project's mark, like the files tree (W74).
  return <NodeIcon nodeId={result.nodeId} name={name} role={result.item ?? fileRoleAt(name, result.path)} className={className} />;
}
