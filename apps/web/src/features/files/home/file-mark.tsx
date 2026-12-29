import type { Thing } from "@/features/changes/what-happened";
import { fileRoleAt } from "../display-name";
import { NodeIcon } from "../node-icon";

/**
 * A Home item's mark while it has no icon of its own (features/icons): a design's by its kind (a
 * CAD model's, a circuit board's), a skill's, a memory file's, a project.md's project mark, any
 * other file's by its kind.
 */
export function HomeFileMark({ file, className }: { file: Pick<Thing, "kind" | "name" | "path" | "mediaType" | "nodeId">; className?: string }) {
  return (
    <NodeIcon
      nodeId={file.kind === "design" ? file.nodeId : null}
      name={file.name}
      mediaType={file.mediaType}
      role={file.kind === "file" ? fileRoleAt(file.name, file.path) : file.kind}
      className={className}
    />
  );
}
