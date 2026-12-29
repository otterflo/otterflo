import type { SharedByMe, SharedWithMe } from "@/features/files/shares";

/*
 * Who can open a design, in the words of Share: its team folder's people, or, for one in Private, the
 * person and whoever they shared it with. A plain function, so the tests need no app.
 */

export interface WhoCanOpen {
  words: string;
  /** How many people that is, when the words don't say it. */
  count: string | null;
}

export function whoCanOpen({
  workspace,
  team,
  isMine,
  within,
  mine,
  withMe,
}: {
  workspace: string;
  /** The team folder it is in. */
  team: { name: string; isGeneral?: boolean; memberCount: number } | null | undefined;
  /** It is in the person's own Private. */
  isMine: boolean;
  /** The design and the folders around it: sharing one of them shares what is in it. */
  within: readonly string[];
  /** What the person shared of their Private, once it is known. */
  mine: readonly SharedByMe[] | undefined;
  /** What others shared with them. */
  withMe: readonly SharedWithMe[] | undefined;
}): WhoCanOpen | null {
  if (team) {
    return team.isGeneral
      ? { words: `Everyone in ${workspace}`, count: null }
      : { words: `People who can open ${team.name}`, count: `${team.memberCount} ${team.memberCount === 1 ? "person" : "people"}` };
  }
  const has = (nodeId: string) => within.includes(nodeId);
  if (isMine) {
    if (!mine) return null;
    const names = [...new Map(mine.filter((item) => has(item.nodeId)).flatMap((item) => item.people.map((person) => [person.userId, person.name]))).values()];
    if (names.length === 0) return { words: "Only you", count: null };
    if (names.length === 1) return { words: `You and ${names[0]}`, count: null };
    return { words: `You, ${names[0]} and ${names.length === 2 ? names[1] : `${names.length - 1} others`}`, count: null };
  }
  const from = withMe?.find((item) => has(item.nodeId))?.sharedBy.name;
  return from ? { words: `${from} and the people they shared it with`, count: null } : null;
}
