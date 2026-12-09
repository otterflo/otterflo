import { HugeiconsIcon, MagicWand01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/**
 * A skill's mark (contracts/skills.md, "In Files"): the wand, in the skill teal, wherever a skill
 * shows: its folder in the tree, the Guide's Skills, the skill page and the chat lines.
 * `tone="plain"` leaves the color to the caller.
 */
export function SkillIcon({ className, strokeWidth = 1.5, tone = "skill" }: { className?: string; strokeWidth?: number; tone?: "skill" | "plain" }) {
  return (
    <HugeiconsIcon
      icon={MagicWand01Icon}
      strokeWidth={strokeWidth}
      aria-hidden
      data-skill-icon=""
      className={cn("size-4 shrink-0", className, tone === "skill" && "text-file-skill")}
    />
  );
}
