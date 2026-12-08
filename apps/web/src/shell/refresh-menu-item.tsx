import { useQueryClient } from "@tanstack/react-query";
import { DropdownMenuItem } from "@otterflo/ui/components/dropdown-menu";
import { ArrowReloadHorizontalIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";

/** A side panel ··›'s Refresh: asks again for everything on screen. */
export function RefreshMenuItem() {
  const queryClient = useQueryClient();
  return (
    <DropdownMenuItem onClick={() => void queryClient.invalidateQueries({ type: "active" })}>
      <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.5} />
      Refresh
    </DropdownMenuItem>
  );
}
