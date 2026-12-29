import { Link } from "@tanstack/react-router";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { Switch } from "@otterflo/ui/components/switch";
import { Tag } from "@otterflo/ui/components/tag";
import { ZoomInAreaIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { PagePlace } from "@/features/tools/tool-page";
import { lookupIcon } from "./lookup-icons";
import { lookupsAt } from "./routes";
import type { LookupUnavailableReason } from "./types";

/** The page of all of them, in the top row. */
export const LOOKUPS: PagePlace = { icon: ZoomInAreaIcon, label: "Built-in Lookups" };

/** The same, leading back to it. */
export const TO_LOOKUPS: PagePlace = { ...LOOKUPS, render: <Link {...lookupsAt.page()} /> };

/** A lookup's own icon, 28 wide. */
export function LookupMark({ id, off = false }: { id: string; off?: boolean }) {
  return (
    <span aria-hidden className={cn("flex size-7 shrink-0 items-center justify-center rounded-[7px] bg-chip", off ? "text-muted-foreground" : "text-foreground")}>
      <IconSlot icon={lookupIcon(id)} size={16} />
    </span>
  );
}

/** Why a lookup can't be used on this server. */
export function UnavailableTag({ reason }: { reason: LookupUnavailableReason | null }) {
  return <Tag tone="gray">{reason === "paused" ? "Not available right now" : "Coming soon"}</Tag>;
}

/** On or off, for owners and admins. A member reads the word where it is off, and nothing where all is as it should be. */
export function OnOff({ label, on, canManage, onChange }: { /** What it turns on: "Social media". */ label: string; on: boolean; canManage: boolean; onChange: (on: boolean) => void }) {
  if (!canManage) return on ? null : <Tag tone="gray">Off</Tag>;
  return <Switch aria-label={label} checked={on} onCheckedChange={(next) => onChange(next)} />;
}
