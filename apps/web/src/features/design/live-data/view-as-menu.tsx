import type { ReactElement } from "react";
import { Face } from "@otterflo/ui/components/face";
import { PersonMenu } from "@/features/people/person-menu";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { setViewAs, useViewAs } from "./api";

const MYSELF = "me";

/** Whether the person may preview a design as someone else: owners and admins (contracts/design.md, "Preview as"). */
export function useCanPreviewAs(): boolean {
  const { workspace } = useActiveWorkspace();
  return workspace.role === "owner" || workspace.role === "admin";
}

/**
 * Preview as (W108): pick a member to see the design's live values as they would, never more
 * than the person picking can see. The inspector and the bar open the same menu.
 */
export function ViewAsMenu({ nodeId, trigger, align = "start" }: { nodeId: string; trigger: ReactElement; align?: "start" | "center" | "end" }) {
  const { me } = useActiveWorkspace();
  const viewAs = useViewAs(nodeId);
  return (
    <PersonMenu
      label="Preview the values as"
      value={viewAs ? { type: "user", id: viewAs.userId, name: viewAs.name } : MYSELF}
      first={[{ value: MYSELF, label: "Yourself", icon: <Face name={me.user.name} picture={me.user.image} size={20} aria-hidden /> }]}
      exclude={me.user.id}
      noOne={false}
      onPick={(who) => setViewAs(nodeId, who && typeof who === "object" ? { userId: who.id, name: who.name } : null)}
      trigger={trigger}
      align={align}
    />
  );
}
