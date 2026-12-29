import { useQuery } from "@tanstack/react-query";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Face } from "@otterflo/ui/components/face";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { InboxFace } from "./rows";

/** People's pictures, by their id. */
export type Pictures = ReadonlyMap<string, string>;

const NONE: Pictures = new Map();
const picturesOf = (members: ReadonlyArray<{ userId: string; image: string | null }>): Pictures => new Map(members.flatMap(({ userId, image }) => (image ? [[userId, image] as const] : [])));

/** The members' pictures. One reading is enough for a whole list of faces. */
export function usePictures(): Pictures {
  const { workspace } = useActiveWorkspace();
  return useQuery({ ...membersQuery(workspace.id), select: picturesOf }).data ?? NONE;
}

/** Who or what an item is from, 20 wide. The name stands beside it, so a screen reader hears only that. */
export function ItemFace({ face, pictures }: { face: InboxFace; pictures: Pictures }) {
  if ("icon" in face) return <ColorIcon name={face.icon} size={18} />;
  if ("person" in face) {
    const { name, userId, picture } = face.person;
    return <Face aria-hidden size={20} name={name} picture={picture ?? (userId ? pictures.get(userId) : null)} />;
  }
  return <Face aria-hidden size={20} agent={{ harness: face.agent?.id, name: "" }} />;
}
