import type { PartIcon } from "@otterflo/ui/components/icon-slot";
import { Tag, type TagTone } from "@otterflo/ui/components/tag";
import { Edit02Icon, GitMergeIcon, HourglassIcon } from "@otterflo/ui/lib/icons";
import { lineCount, linesSaid } from "@otterflo/ui/lib/line-count";
import { cn } from "@otterflo/ui/lib/utils";

/** What a chat or a change did: lines where they were counted, else how many files. */
export interface ChangeFacts {
  added: number | null;
  removed: number | null;
  files: number;
}

export interface ChangeTag {
  tone: TagTone;
  text: string;
  /** Said aloud in place of a sign and a number. */
  label?: string;
  /** What stands for the words in a very narrow side panel. Counts have none: they stay whole. */
  icon?: PartIcon;
}

export { lineCount };

/**
 * The tags a row gets, the most useful fact first: it waits for this person; else its pull request
 * is merged; else its lines; else its files. Nothing changed gets none.
 */
export function changeTags({
  waiting = false,
  merged = false,
  changes,
}: {
  /** It waits for the person reading, not just for someone. */
  waiting?: boolean;
  merged?: boolean;
  changes?: ChangeFacts | null;
}): ChangeTag[] {
  if (waiting) return [{ tone: "amber", text: "Waiting for you", icon: HourglassIcon }];
  if (merged) return [{ tone: "green", text: "Merged", icon: GitMergeIcon }];
  if (!changes) return [];
  const added = changes.added ?? 0;
  const removed = changes.removed ?? 0;
  if (added > 0 || removed > 0) {
    return [
      ...(added > 0 ? [{ tone: "green" as const, text: `+${lineCount(added)}`, label: linesSaid(added, "added") }] : []),
      ...(removed > 0 ? [{ tone: "red" as const, text: `\u2212${lineCount(removed)}`, label: linesSaid(removed, "removed") }] : []),
    ];
  }
  if (changes.files > 1) return [{ tone: "blue", text: `${changes.files.toLocaleString("en-US")} files`, label: `${changes.files.toLocaleString("en-US")} files changed` }];
  return changes.files === 1 ? [{ tone: "blue", text: "Changed", icon: Edit02Icon }] : [];
}

/** A row's tags, side by side: `row` on a side panel's second line, `page` everywhere else. */
export function ChangeTags({ tags, size = "page", className }: { tags: readonly ChangeTag[]; size?: "row" | "page"; className?: string }) {
  if (tags.length === 0) return null;
  return (
    <span className={cn("flex shrink-0 items-center", size === "row" ? "gap-[5px]" : "gap-1", className)}>
      {tags.map((tag) => (
        <Tag key={tag.text} tone={tag.tone} size={size} label={tag.label} icon={size === "row" ? tag.icon : undefined}>
          {tag.text}
        </Tag>
      ))}
    </span>
  );
}
