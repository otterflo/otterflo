import { ColorIcon } from "@otterflo/ui/components/color-icon";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/** The name of a thing's colorful icon, or a thin Hugeicon for an action or a state. */
export type AnyIconValue = ColorIconName | IconSvgElement;

/** For a list or a prop that holds both kinds. `strokeWidth` and a text color reach only the thin ones. */
export function AnyIcon({ icon, strokeWidth = 1.5, className }: { icon: AnyIconValue; strokeWidth?: number; className?: string }) {
  if (typeof icon === "string") return <ColorIcon name={icon} className={className} />;
  return <HugeiconsIcon icon={icon} strokeWidth={strokeWidth} aria-hidden className={cn("shrink-0", className)} />;
}
