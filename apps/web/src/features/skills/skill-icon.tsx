import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";

/**
 * A skill's mark (contracts/skills.md, "In Files"), wherever a skill shows: its folder in the
 * tree, the Guide's Skills, the skill page and the chat lines.
 */
export function SkillIcon({ className }: { className?: string }) {
  return <ColorIcon name={ROLE_DRAWINGS.skill} className={className} />;
}
