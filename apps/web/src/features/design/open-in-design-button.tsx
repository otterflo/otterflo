import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowUpRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useNarrowBar } from "@/features/files/editor/file-bar";

/**
 * Open in Design, the one action of a design open in Files (First Light, "File header (unified)"):
 * a quiet 24px button in the bar; in a narrow bar (beside a chat), its arrow alone, named in a tooltip.
 */
export function OpenInDesignButton({ onClick }: { onClick: () => void }) {
  const narrow = useNarrowBar();
  return (
    <Tooltip disabled={!narrow}>
      <TooltipTrigger render={<Button variant="secondary" size="sm" onClick={onClick} className="@max-[640px]:size-6 @max-[640px]:px-0!" />}>
        <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.75} data-icon="inline-start" />
        <span className="@max-[640px]:sr-only">Open in Design</span>
      </TooltipTrigger>
      <TooltipContent>Open in Design</TooltipContent>
    </Tooltip>
  );
}
