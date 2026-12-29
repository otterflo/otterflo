import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { ListRow } from "@otterflo/ui/components/list-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Spinner } from "@otterflo/ui/components/spinner";
import { toast } from "@otterflo/ui/components/sonner";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { FileIcon } from "@/features/files/file-icon";
import { formatBytes } from "@/features/desktop/format";
import { useSkillsSettle } from "./api";
import { skillFilePath } from "./model";
import type { SkillDetail } from "./types";

/** The files beside a skill's words, such as a template: each opens, and who can change the skill attaches more. */
export function SkillFiles({ skill }: { skill: SkillDetail }) {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const session = useWorkspaceStorage();
  const settle = useSkillsSettle(workspace.id);
  const input = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const folder = nodeAtPath(tree, skill.path);
  // The workspace's own skills have no folder to put a file in.
  const canAdd = skill.canEdit && session !== null && folder?.kind === "folder";
  if (skill.files.length === 0 && !canAdd) return null;

  const add = async (picked: FileList | null) => {
    const files = [...(picked ?? [])];
    if (!files.length || !session || !folder) return;
    setAdding(true);
    let done = 0;
    try {
      for (const file of files) {
        await session.storage.createFile({ parentId: folder.id, name: file.name, body: file, mediaType: file.type || undefined });
        done += 1;
      }
      toast.success(files.length === 1 ? `Attached ${files[0]!.name}` : `Attached ${files.length} files`, { description: "Agents find it beside the instructions." });
    } catch (error) {
      const name = files[done]!.name;
      toast.error(isApiError(error, "name_taken") ? `${name} is there already` : `Couldn't attach ${name}`, {
        description: isApiError(error, "name_taken") ? "Give yours another name, or delete the one that is there." : error instanceof Error ? error.message : undefined,
      });
    } finally {
      settle();
      setAdding(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <section aria-label="Files">
      <SectionTitle
        action={
          canAdd ? (
            <button type="button" disabled={adding} onClick={() => input.current?.click()}>
              {adding ? <Spinner variant="current" /> : null}
              Attach a file
            </button>
          ) : null
        }
      >
        Files
      </SectionTitle>
      {canAdd ? <input ref={input} type="file" multiple hidden onChange={(event) => void add(event.target.files)} /> : null}
      {skill.files.length ? (
        <ul className="pt-1">
          {skill.files.map((file) => {
            const node = nodeAtPath(tree, skillFilePath(skill, file.path));
            return (
              <li key={file.path}>
                <ListRow picture={<FileIcon name={file.path} className="size-[22px]" />} title={file.path} time={formatBytes(Math.max(file.size, 1024))} divided={false} {...(node ? { render: <Link {...at.file(node)} /> } : {})} />
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="pt-1 text-sm text-muted-foreground">A template or an example here helps agents do it your way.</p>
      )}
    </section>
  );
}
