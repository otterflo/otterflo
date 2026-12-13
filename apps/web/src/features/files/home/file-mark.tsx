import { fileRoleAt } from "../display-name";
import { NodeIcon } from "../node-icon";
import type { HomeFile } from "./group";

/**
 * A Home item's mark while it has no icon of its own (features/icons): a design's by its kind (the
 * pen nib, a CAD model's cube, a circuit board's chip), a skill's wand, a memory file's, a
 * project.md's project mark, any other file's by its kind.
 */
export function HomeFileMark({ file, className }: { file: Pick<HomeFile, "kind" | "name" | "path" | "mediaType" | "nodeId">; className?: string }) {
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
