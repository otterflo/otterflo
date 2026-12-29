import type { ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { TeamFolderSquare } from "../file-icon";
import { MyFilesSquare } from "../from-chats";
import { MY_FILES } from "../my-files";
import type { Place } from "./place";

/**
 * The folder at the right of a row, for `ListRow`'s `place`. Without one the name is empty, so its room
 * stays and what is beside it stands under the same thing in the other rows.
 */
export function placeMark(place: Place | null, size = 14): { icon?: ReactNode; name: string } {
  if (!place) return { name: "" };
  if (place.kind === "team") return { icon: <TeamFolderSquare team={place.team} size={size} />, name: place.team.name };
  return place.kind === "private" ? { icon: <MyFilesSquare size={size} />, name: MY_FILES } : { icon: <ColorIcon name="shared" size={size} />, name: "Shared with you" };
}
