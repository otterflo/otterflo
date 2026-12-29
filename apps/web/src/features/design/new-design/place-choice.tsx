import { Fragment } from "react";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { FolderMark } from "@/features/files/folder-mark";
import { MyFilesSquare } from "@/features/files/from-chats";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import type { NewDesignPlace } from "./places";

/** The folder a new design goes in, as a button with its menu. It can be opened from outside: `open`. */
export function PlaceChoice({
  places,
  place,
  onPick,
  open,
  onOpenChange,
}: {
  places: readonly NewDesignPlace[];
  place: NewDesignPlace;
  onPick: (id: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        render={
          <ChoiceButton icon={<PlaceMark place={place} size={14} />} aria-label={`Where it goes: ${place.name}`}>
            {place.name}
          </ChoiceButton>
        }
      />
      <DropdownMenuContent className="max-h-[min(22rem,var(--available-height))] w-60">
        <DropdownMenuRadioGroup value={place.id} onValueChange={(id: string) => id !== place.id && onPick(id)}>
          {places.map((each, index) => (
            <Fragment key={each.id}>
              {index > 0 && places[index - 1]!.kind !== each.kind ? <DropdownMenuSeparator /> : null}
              <DropdownMenuRadioItem value={each.id} label={each.name} closeOnClick onPointerEnter={showCutText}>
                <PlaceMark place={each} size={16} />
                <span {...CUT} className="min-w-0 truncate">
                  {each.name}
                </span>
              </DropdownMenuRadioItem>
            </Fragment>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PlaceMark({ place, size }: { place: NewDesignPlace; size: 14 | 16 }) {
  const state = useTreeState();
  if (place.kind === "private") return <MyFilesSquare size={size} />;
  if (place.kind === "team") return <TeamFolderSquare team={place.team} size={size} />;
  const folder = getNode(state, place.id);
  return folder ? <FolderMark folder={folder} state={state} size={size === 14 ? "xs" : "sm"} /> : null;
}
