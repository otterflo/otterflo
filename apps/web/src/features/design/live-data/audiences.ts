/*
 * "Who sees values" (W108): for a binding, the source's audiences with their member counts and
 * whether its columns are visible, masked or hidden for each (contracts/design.md, "Live data").
 */
import { plural } from "./labels";

export type Access = "visible" | "masked" | "hidden";

export interface AudienceAccess {
  /** Null for the default audience: everyone in none of the source's audiences. */
  id: string | null;
  name: string;
  members: number;
  access: Access;
  /** The caller's own audience on the source. */
  yours: boolean;
  /** The audience of the person the caller previews as (Preview as). */
  previewing: boolean;
}

export interface AudienceRow {
  key: string;
  label: string;
  people: string;
  access: Access;
  yours: boolean;
}

type Loose = Record<string, unknown>;

const isObject = (value: unknown): value is Loose => typeof value === "object" && value !== null && !Array.isArray(value);

function readAccess(value: unknown): Access {
  return value === "visible" || value === "masked" ? value : "hidden";
}

function readAudience(raw: unknown): AudienceAccess | null {
  if (!isObject(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id : null;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name : id === null ? "Everyone else" : "Audience";
  const count = [raw.members, raw.memberCount, raw.people, raw.count].find((value) => typeof value === "number");
  const members = Array.isArray(raw.members) ? raw.members.length : typeof count === "number" ? count : 0;
  return { id, name, members, access: readAccess(raw.access ?? raw.level), yours: raw.yours === true, previewing: raw.previewing === true };
}

/**
 * The audiences of one binding, from the data endpoint's `audiences`. It reads either a map by
 * binding id or a list of `{ binding, audiences }`, so the panel keeps working whichever the
 * API settles on.
 */
export function audiencesFor(audiences: unknown, bindingId: string): AudienceAccess[] {
  let list: unknown = null;
  if (Array.isArray(audiences)) {
    const entry = audiences.find(
      (item) => isObject(item) && (item.binding === bindingId || item.bindingId === bindingId || (item.id === bindingId && Array.isArray(item.audiences))),
    );
    list = isObject(entry) ? entry.audiences : null;
  } else if (isObject(audiences)) {
    list = audiences[bindingId];
    if (isObject(list) && Array.isArray(list.audiences)) list = list.audiences;
  }
  if (!Array.isArray(list)) return [];
  return list.map(readAudience).filter((item): item is AudienceAccess => item !== null);
}

/** "Finance", "Everyone else, masked"; the default audience goes last. */
export function audienceRows(audiences: readonly AudienceAccess[]): AudienceRow[] {
  const ordered = [...audiences.filter((item) => item.id !== null), ...audiences.filter((item) => item.id === null)];
  return ordered.map((item) => {
    const name = item.id === null ? "Everyone else" : item.name;
    return {
      key: item.id ?? "default",
      label: item.access === "visible" ? name : `${name}, ${item.access}`,
      people: plural(item.members, "person", "people"),
      access: item.access,
      yours: item.yours,
    };
  });
}

/** The audience of the person being previewed, for "Viewing as Sam Taylor · Support". */
export function previewAudienceName(audiences: unknown, bindingIds: readonly string[]): string | null {
  for (const id of bindingIds) {
    const found = audiencesFor(audiences, id).find((item) => item.previewing);
    if (found) return found.id === null ? "Everyone else" : found.name;
  }
  return null;
}
