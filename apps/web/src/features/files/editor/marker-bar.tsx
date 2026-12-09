import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, type TreeNode } from "@/lib/tree/tree-state";
import { MemoryIcon } from "@/features/memory/memory-icon";
import { skillQuery } from "@/features/skills/api";
import { usageLine } from "@/features/skills/model";
import { SkillIcon } from "@/features/skills/skill-icon";
import { fileRole, isSkillNode } from "../display-name";
import { isMyFilesRoot } from "../my-files";

/*
 * The bar above a file that marks something (contracts/memory.md, "In the editor"; contracts/
 * skills.md, "In Files"): a memory file says whose memory it is and opens the Guide; a skill's
 * SKILL.md names the skill, how often it was used, and opens its page. Every other file has none.
 */

const BAR = "flex min-h-7 shrink-0 items-center gap-1.5 pb-2 text-xs text-muted-foreground";
const LINK = "shrink-0 font-medium text-link hover:underline";

export function MarkerFileBar({ node, className }: { node: TreeNode; className?: string }) {
  const tree = useTreeState();
  if (node.kind !== "file") return null;
  if (fileRole(node, tree) === "memory") return <MemoryFileBar node={node} className={className} />;
  const folder = node.parentId ? getNode(tree, node.parentId) : undefined;
  if (node.name.toLowerCase() === "skill.md" && folder && isSkillNode(folder, tree)) return <SkillFileBar folder={folder} className={className} />;
  return null;
}

/** "What Otterflo remembers for Fernway · Open in the Guide". */
function MemoryFileBar({ node, className }: { node: TreeNode; className?: string }) {
  const tree = useTreeState();
  // The file's place: its project's folder, its teamspace's, or the person's own Private.
  const parent = node.parentId ? getNode(tree, node.parentId) : undefined;
  let root = parent;
  while (root?.parentId) root = getNode(tree, root.parentId);
  const where = !root ? "this place" : isMyFilesRoot(root) ? "you" : parent && parent.id !== root.id ? parent.name : root.name;
  return <MemoryBarView where={where} className={className} />;
}

export function MemoryBarView({ where, className, action }: { where: string; className?: string; action?: ReactNode }) {
  return (
    <div className={cn(BAR, className)} role="note">
      <MemoryIcon className="size-3.5" />
      <span className="truncate">What Otterflo remembers for {where}</span>
      <span aria-hidden>·</span>
      {action ?? (
        <Link {...at.guide()} className={LINK}>
          Open in the Guide
        </Link>
      )}
    </div>
  );
}

/** "Skill: Launch email · Used 12 times · Open the skill page". */
function SkillFileBar({ folder, className }: { folder: TreeNode; className?: string }) {
  const { workspace } = useActiveWorkspace();
  const skill = useQuery({ ...skillQuery(workspace.id, folder.id), retry: false });
  return (
    <SkillBarView
      title={skill.data?.title ?? folder.name}
      usage={skill.data ? usageLine(skill.data).replace(/ · last .*$/, "") : null}
      skill={{ id: folder.id, name: folder.name }}
      className={className}
    />
  );
}

export function SkillBarView({ title, usage, skill, className, action }: { title: string; usage: string | null; skill: { id: string; name: string }; className?: string; action?: ReactNode }) {
  return (
    <div className={cn(BAR, className)} role="note">
      <SkillIcon className="size-3.5" />
      <span className="truncate">Skill: {title}</span>
      {usage ? (
        <>
          <span aria-hidden>·</span>
          <span className="shrink-0">{usage}</span>
        </>
      ) : null}
      <span aria-hidden>·</span>
      {action ?? (
        // The skill folder's own tab, beside the chat, as the tree opens it.
        <Link {...at.file({ id: skill.id, name: skill.name })} className={LINK}>
          Open the skill page
        </Link>
      )}
    </div>
  );
}

/** Both bars on fixtures, for the dev gallery (features/memory/dev-gallery.tsx): no workspace, so no links. */
export function MarkerBarsPreview({ only, className }: { only?: "memory" | "skill"; className?: string }) {
  return (
    <>
      {only !== "skill" ? <MemoryBarView where="Fernway" className={className} action={<span className={LINK}>Open in the Guide</span>} /> : null}
      {only !== "memory" ? (
        <SkillBarView title="Launch email" usage="Used 12 times" skill={{ id: "", name: "" }} className={className} action={<span className={LINK}>Open the skill page</span>} />
      ) : null}
    </>
  );
}
