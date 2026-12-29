import { Link } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, LockIcon } from "@otterflo/ui/lib/icons";
import { useSkillsMutation } from "./api";
import { skillTarget, theSkill } from "./model";
import { SkillIcon } from "./skill-icon";
import type { SkillNote } from "./types";

/*
 * A skill line in a chat or a task's activity (contracts/skills.md, "In chats and tasks"; Paper
 * "Skills · Chat · Used skill + Saved as a skill", 3YC4-0): one line, the skill's icon, its title
 * in the text color and the actions in the link color.
 *
 * - "Saved a skill: Launch email · Open · Undo" (Undo deletes the new skill: one in a folder goes to Files' trash, the workspace's own is gone).
 * - "Improved the Launch email skill: added "check image alt text" · Open · Undo" (Undo restores
 *   the version before).
 * - "Saved a skill for you: Launch email · Open · Undo" (the audience rule kept it in Private).
 */

const ACTION = "shrink-0 font-medium text-link hover:underline disabled:opacity-60";

export function skillNoteText(note: Pick<SkillNote, "action" | "skill" | "reason">): { lead: string; body: string } {
  if (note.action === "improved") return { lead: `Improved ${theSkill(note.skill.title)}`, body: note.reason?.trim() ?? "" };
  if (note.action === "saved_for_person") return { lead: "Saved a skill for you", body: note.skill.title };
  return { lead: "Saved a skill", body: note.skill.title };
}

export function SkillNoteLine({ workspaceId, note }: { workspaceId: string; note: SkillNote }) {
  const undo = useSkillsMutation(workspaceId, async (client, input: SkillNote): Promise<void> => {
    if (input.action === "improved" && input.previousVersion !== null) await client.restore(workspaceId, input.skill.id, input.previousVersion);
    else await client.remove(workspaceId, input.skill.id);
  });
  const { lead, body } = skillNoteText(note);
  const open = <Link {...skillTarget(note.skill)} className={ACTION}>Open</Link>;

  if (note.undone) {
    return (
      <div className="flex min-h-6 items-center gap-1.5 text-[13px] text-muted-foreground" data-skill-note={note.id}>
        <SkillIcon className="size-3.5" />
        <span>{note.action === "improved" ? `Undid the change to ${note.skill.title}` : `Undid saving ${note.skill.title}`}</span>
      </div>
    );
  }

  return (
    <div className="flex min-h-6 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] text-muted-foreground" data-skill-note={note.id}>
      <SkillIcon className="size-3.5" />
      <span className="shrink-0">{body ? `${lead}:` : lead}</span>
      {body ? <span className="min-w-0 text-foreground">{body}</span> : null}
      {note.action === "saved_for_person" ? <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-label="Only you see this" className="size-3 shrink-0" /> : null}
      <span aria-hidden>·</span>
      {open}
      {note.canUndo ? (
        <>
          <span aria-hidden>·</span>
          <button
            type="button"
            className={ACTION}
            disabled={undo.isPending}
            onClick={() =>
              undo.mutate(note, {
                onSuccess: () => toast.success(note.action === "improved" ? `Put ${note.skill.title} back as it was` : `Undid saving ${note.skill.title}`),
                onError: (error) => toast.error("Couldn't undo it", { description: error.message }),
              })
            }
          >
            Undo
          </button>
        </>
      ) : null}
    </div>
  );
}
