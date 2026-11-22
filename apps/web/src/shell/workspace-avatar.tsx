import { cn } from "@otterflo/ui/lib/utils";
import { teamGradient } from "@otterflo/ui/lib/team-colors";

/**
 * A workspace's square: its first letter on the indigo gradient (W02, title bar). 20px with
 * radius 5 in the switcher and the onboarding field.
 */
export function WorkspaceAvatar({
  name,
  size = 20,
  className,
}: {
  name: string;
  size?: 16 | 20 | 24;
  className?: string;
}) {
  const letter = name.trim().charAt(0).toUpperCase() || "?";
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-bold text-white",
        size === 16 && "size-4 rounded-[4px] text-[9px] leading-[10px]",
        size === 20 && "size-5 rounded-[5px] text-[11px] leading-3",
        size === 24 && "size-6 rounded-sm text-xs leading-[14px]",
        className,
      )}
      style={{ backgroundImage: teamGradient("indigo").gradient }}
    >
      {letter}
    </span>
  );
}
