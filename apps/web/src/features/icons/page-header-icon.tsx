import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { HugeiconsIcon, SmileIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { IconPicker } from "./icon-picker";
import { parseIcon } from "./icon-value";
import { IconGlyph } from "./item-icon";
import { useNodeIcon, useSetIcon } from "./queries";

/*
 * A page header's icon (Paper board "Icons for anything", the page header): the item's icon large,
 * with "Change icon" beside it on hover of the header. Without one, the header shows the
 * optional fallback and "Add icon" on hover. The header puts `PAGE_HEADER_GROUP`
 * on the element whose hover shows the button. People who can't change the item see the icon only.
 */

/** The class a page header adds so hovering it shows "Change icon". */
export const PAGE_HEADER_GROUP = "group/page-header";

export function PageHeaderIcon({
  nodeId,
  icon,
  folder,
  fallback,
  canEdit = true,
  iconOnly = false,
  className,
}: {
  /** The node the icon is set on: a task's file, a project's or design's folder, any file or folder. */
  nodeId: string | null | undefined;
  /** The value when the caller already has it (a task's or project's `icon`); else it is looked up. */
  icon?: string | null;
  folder?: boolean;
  fallback?: ReactNode;
  canEdit?: boolean;
  /** Show just the labeled icon button beside an inline title. Without a mark, keep the text trigger. */
  iconOnly?: boolean;
  className?: string;
}) {
  const looked = useNodeIcon(icon === undefined ? nodeId : null);
  const raw = icon === undefined ? looked : icon;
  const value = parseIcon(raw);
  const set = useSetIcon();
  const mark = value ? <IconGlyph value={value} size="lg" className={canEdit ? undefined : className} /> : fallback;
  if (!nodeId || !canEdit) return mark ?? null;

  const pick = (next: string | null) => set.mutate({ nodeId, icon: next });
  const button = (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        "text-muted-foreground opacity-0 transition-opacity group-hover/page-header:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100",
      )}
    >
      {value ? "Change icon" : "Add icon"}
    </Button>
  );

  return (
    <div className={cn("flex items-center gap-2", !value && "h-6", className)}>
      {mark ? (
        <IconPicker
          folder={folder}
          value={raw}
          onPick={pick}
          trigger={
            <button type="button" aria-label={value ? "Change icon" : "Add icon"} className="rounded-lg outline-none hover:bg-accent focus-visible:bg-accent">
              {mark}
            </button>
          }
        />
      ) : null}
      {!iconOnly || !mark ? <IconPicker folder={folder} value={raw} onPick={pick} trigger={button} /> : null}
    </div>
  );
}

/**
 * A compact "Change icon" button for a header bar that has no room for a large icon (the design
 * canvas's bar): the item's icon small, or the fallback (a smiley by default), opening the picker.
 */
export function ChangeIconButton({ nodeId, folder, fallback, className }: { nodeId: string; folder?: boolean; fallback?: ReactNode; className?: string }) {
  const raw = useNodeIcon(nodeId);
  const value = parseIcon(raw);
  const set = useSetIcon();
  return (
    <IconPicker
      folder={folder}
      value={raw}
      align="end"
      onPick={(next) => set.mutate({ nodeId, icon: next })}
      trigger={
        <Button variant="ghost" size="icon-sm" aria-label={value ? "Change icon" : "Add icon"} title={value ? "Change icon" : "Add icon"} className={className}>
          {value ? <IconGlyph value={value} size="xs" /> : (fallback ?? <HugeiconsIcon icon={SmileIcon} strokeWidth={1.5} />)}
        </Button>
      }
    />
  );
}
