import { byOf } from "@/features/changes/change-entries";
import type { ThingChange } from "@/features/changes/thing-history";
import { lineHunks, type Marked } from "@/features/changes/line-diff";
import { isRewritten, wordDiff } from "@/features/changes/word-diff";
import { groupVersions } from "@/features/files/history";
import type { InstructionVersion, StoredScope } from "@/features/instructions/types";
import type { GuidePlace } from "@/features/memory/model";
import { placeLabel } from "@/features/memory/model";
import type { RecentMemory } from "@/features/memory/types";
import { skillWhere } from "@/features/skills/model";
import type { SkillChange } from "@/features/skills/types";
import type { Version } from "@/lib/storage/types";

/*
 * What changed in the Guide, as the lines of its History: every version of its texts, what agents
 * remembered lately, and the skills made and improved lately.
 */

/** A text of the Guide after a change: How we work, Just for you, or a team folder's own notes. */
export interface TextChange extends ThingChange {
  what: "text";
  of: StoredScope | "notes";
  version: number;
  /** The version before it. Null for the first. */
  before: number | null;
  isNewest: boolean;
  /** Why, in the words of whoever suggested it. */
  reason: string | null;
  /** What else is known of it: who said yes to it, and the computer an agent wrote it from. */
  facts: readonly string[];
  /** What it said before and says after. Null for notes: they are a file, read once the change is on the page. */
  texts: { before: string; after: string } | null;
}

export interface MemoryChange extends ThingChange {
  what: "memory";
  item: RecentMemory;
}

export interface SkillsChange extends ThingChange {
  what: "skill";
  change: SkillChange;
}

export type GuideChange = TextChange | MemoryChange | SkillsChange;

const titleOf = (text: string, { isFirst, isBack }: { isFirst: boolean; isBack: boolean }) => (isBack ? `Went back to an earlier version of ${text}` : isFirst ? `Wrote ${text}` : `Changed ${text}`);

/** The versions of How we work or of Just for you, the newest first as they come. */
export function storedChanges(scope: StoredScope, name: string, versions: readonly InstructionVersion[], me: string): TextChange[] {
  return versions.map((version, index) => {
    const before = versions[index + 1];
    const { userId, name: who, agent } = version.createdBy;
    return {
      what: "text",
      of: scope,
      key: `${scope}:${version.version}`,
      at: version.createdAt,
      by: byOf({ userId, name: who }, agent, null, me),
      title: titleOf(name, { isFirst: version.version === 1, isBack: version.restoredFrom !== null }),
      version: version.version,
      before: version.version > 1 ? version.version - 1 : null,
      isNewest: index === 0,
      // One that went back has the server's own words there, which the title says already.
      reason: version.restoredFrom === null ? version.reason : null,
      facts: [...(version.approvedBy ? [`Approved by ${version.approvedBy.name}`] : []), ...(version.createdBy.device ? [`On ${version.createdBy.device}`] : [])],
      // The oldest one that was read has nothing to stand beside, unless it is the first there was.
      texts: before || version.version === 1 ? { before: before?.content ?? "", after: version.content } : null,
    };
  });
}

/** The versions of a team folder's `AGENTS.md`, saves close together as one. */
export function notesChanges(versions: readonly Version[], me: string): TextChange[] {
  return groupVersions(versions).map((saves, index) => {
    const [newest, oldest] = [saves[0]!, saves[saves.length - 1]!.version];
    const { userId, name, agent } = newest.createdBy;
    return {
      what: "text",
      of: "notes",
      key: `notes:${newest.version}`,
      at: newest.createdAt,
      by: byOf({ userId, name }, agent ?? null, null, me),
      title: titleOf("the notes", { isFirst: oldest === 1, isBack: newest.restoredFrom != null }),
      version: newest.version,
      before: oldest > 1 ? oldest - 1 : null,
      isNewest: index === 0,
      reason: null,
      facts: [],
      texts: null,
    };
  });
}

type Where = { scope: string; team: { id: string } | null };

/** Whether something is in a place of the Guide. A team folder's place has its projects' too. */
const isIn = ({ scope, team }: Where, place: GuidePlace) => (place.scope === "team" ? team?.id === place.teamId : scope === place.scope);

/** What agents saved lately. Null for a place is all of them. */
export function memoryChanges(items: readonly RecentMemory[], place: GuidePlace | null, me: string): MemoryChange[] {
  return items
    .filter(({ action, memory }) => action !== "suggested" && (!place || isIn(memory, place)))
    .map((item) => {
      const by = item.memory.addedBy;
      return { what: "memory", item, key: `memory:${item.memory.id}`, at: item.savedAt, by: byOf(by, by?.agent ?? null, null, me), title: `Remembered: ${item.memory.text}` };
    });
}

const DID = { made: "Made", improved: "Improved", imported: "Imported" } as const;

/** The skills agents and people made, improved and brought in lately. */
export function skillChanges(items: readonly SkillChange[], place: GuidePlace | null, me: string): SkillsChange[] {
  return items
    .filter(({ skill }) => !place || isIn(skill, place))
    .map((change) => ({
      what: "skill",
      change,
      key: `skill:${change.skill.id}:${change.at}`,
      at: change.at,
      by: byOf(change.by, change.by?.agent ?? null, null, me),
      title: `${DID[change.change]} ${change.skill.title}`,
    }));
}

/** All of them, the newest first. */
export const newestChanges = (...lists: readonly (readonly GuideChange[])[]): GuideChange[] => lists.flat().sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

/** Where a change was, in a word beside it. Null for the Guide's texts: their name is in the title. */
export function changePlace(change: GuideChange, workspaceName: string): string | null {
  if (change.what === "memory") return placeLabel(change.item.memory, workspaceName);
  return change.what === "skill" ? skillWhere(change.change.skill, workspaceName) : null;
}

/** A text's lines after a change, with the words that went and the words that came. An empty line stays one. */
export function changedText(before: string, after: string): Marked[][] {
  const now = after.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  const lines: Marked[][] = [];
  let at = 1;
  for (const hunk of lineHunks(before, after)) {
    for (; at < hunk.after; at++) lines.push([{ text: now[at - 1] ?? "" }]);
    const most = Math.max(hunk.removed.length, hunk.added.length);
    const gone: Marked[][] = [];
    const come: Marked[][] = [];
    for (let index = 0; index < most; index++) {
      const [was, is] = [hunk.removed[index], hunk.added[index]];
      const words = was !== undefined && is !== undefined ? wordDiff(was, is) : null;
      if (words && !isRewritten(words)) {
        // A line that says it a little differently stands between the ones that went and the ones that came.
        lines.push(...gone.splice(0), ...come.splice(0), words);
        continue;
      }
      if (was?.trim()) gone.push([{ text: was, mark: "removed" }]);
      if (is !== undefined) come.push(is.trim() ? [{ text: is, mark: "added" }] : [{ text: "" }]);
    }
    lines.push(...gone, ...come);
    at += hunk.added.length;
  }
  for (; at <= now.length; at++) lines.push([{ text: now[at - 1] ?? "" }]);
  while (lines.length > 1 && !lines[lines.length - 1]![0]?.text.trim() && lines[lines.length - 1]!.length === 1) lines.pop();
  return lines;
}

/** How many words went and came, for the line: "12 words". */
export function wordCounts(before: string, after: string): { removed: number; added: number } {
  const count = { removed: 0, added: 0 };
  for (const { text, mark } of changedText(before, after).flat()) if (mark) count[mark] += text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  return count;
}
