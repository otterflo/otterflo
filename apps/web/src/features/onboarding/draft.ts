/**
 * What somebody has typed and picked in a company's two steps and hasn't confirmed yet. It is kept on
 * this device for a day, so that a reload, a closed tab or a step back loses none of it; once the
 * server has it, it is forgotten here.
 */
import { useCallback, useEffect, useState } from "react";
import { readStored, writeStored } from "@/lib/local-storage";
import { emptyFindingsDraft, type FindingsDraft } from "./findings";
import { NOTHING_DONE, type SetupProgress } from "./finish-setup";
import type { ColleaguePick, TypedPerson } from "./people";
import type { TeamRow } from "./teams";
import type { BusinessType } from "./types";
import type { InvitationRole } from "@/lib/api/types";

/** The first step. */
export interface CompanyDraft {
  /** The website as they typed it, while it isn't the one that was read. */
  website: string | null;
  /** The lookup started from this page, or null for the one the server knows. */
  lookupId: string | null;
  /** Their changes of what was found, or of the company once it is made. */
  found: FindingsDraft;
  /** What they typed by themselves: for a company without a website, or while it was still being read. */
  own: FindingsDraft;
  /** `own` counts, over whatever is found: they began before the reading was done. */
  mine: boolean;
  /** Only `own` counts: there is no website, or what it said is about somebody else. */
  blank: boolean;
  /** The workspace's address, once they typed one. */
  slug: string | null;
}

export const EMPTY_COMPANY: CompanyDraft = Object.freeze({
  website: null,
  lookupId: null,
  found: emptyFindingsDraft,
  own: emptyFindingsDraft,
  mine: false,
  blank: false,
  slug: null,
});

/** The second step. */
export interface FoldersDraft {
  /** The kind of company `rows` were suggested for. */
  businessType: BusinessType;
  rows: TeamRow[] | null;
  picks: ColleaguePick[];
  typed: TypedPerson[];
  /** In the field, not added yet. */
  text: string;
  /** Why it was handed back there, until it is changed. */
  problem: string | null;
  /** For the next person who is added. */
  role: InvitationRole;
  folder: string | null;
  /** Null while they haven't touched the switch. */
  domainJoin: boolean | null;
  progress: SetupProgress;
}

export const EMPTY_FOLDERS: FoldersDraft = Object.freeze({
  businessType: "other",
  rows: null,
  picks: [],
  typed: [],
  text: "",
  problem: null,
  role: "member",
  folder: null,
  domainJoin: null,
  progress: NOTHING_DONE,
});

const DAY = 24 * 60 * 60 * 1000;
const PREFIX = "otterflo.onboarding.draft";

interface Stored {
  at: number;
  draft: object;
}
const isStored = (value: unknown): value is Stored =>
  typeof value === "object" && value !== null && typeof (value as Stored).at === "number" && typeof (value as Stored).draft === "object" && (value as Stored).draft !== null;

/** The newest of each. A browser that keeps nothing still has them while the page is open. */
const held = new Map<string, object>();
/** Drafts on their way to the device: a little after the last key, because a draft can hold a logo. */
const waiting = new Map<string, ReturnType<typeof setTimeout>>();
const PAUSE_MS = 250;

/** The draft under `key`, or null: none, or one from more than a day ago. Fields it doesn't have yet come from `empty`. */
export function readDraft<Draft extends object>(key: string, empty: Draft, now = Date.now()): Draft | null {
  const here = held.get(key);
  if (here) return here as Draft;
  const stored = readStored<Stored | null>(`${PREFIX}.${key}`, null, (value): value is Stored | null => value === null || isStored(value));
  if (stored && now - stored.at < DAY) return { ...empty, ...(stored.draft as Partial<Draft>) };
  // It had its day. Addresses don't stay on a device for nothing, and a logo takes much of the room there is.
  if (stored) writeStored(`${PREFIX}.${key}`, undefined);
  return null;
}

export function writeDraft(key: string, draft: object | null): void {
  clearTimeout(waiting.get(key));
  waiting.delete(key);
  if (draft) {
    held.set(key, draft);
    waiting.set(key, setTimeout(() => store(key), PAUSE_MS));
  } else {
    held.delete(key);
    writeStored(`${PREFIX}.${key}`, undefined);
  }
}

function store(key: string): void {
  waiting.delete(key);
  writeStored(`${PREFIX}.${key}`, { at: Date.now(), draft: held.get(key) });
}

/** Writes what waits right away: the page is going. */
export function storeDrafts(): void {
  for (const [key, timer] of waiting) {
    clearTimeout(timer);
    store(key);
  }
}

/**
 * A draft as state that outlives the page. `key` says whose it is and what for; the third value
 * forgets it. A change can be a function of the draft, so that two in a row both count.
 */
export function useDraft<Draft extends object>(key: string, empty: Draft): [Draft, (change: Partial<Draft> | ((draft: Draft) => Partial<Draft>)) => void, () => void] {
  const [shown, setShown] = useState(() => ({ key, draft: readDraft(key, empty) ?? empty }));
  let current = shown;
  if (shown.key !== key) {
    current = { key, draft: readDraft(key, empty) ?? empty };
    setShown(current);
  }
  useEffect(() => {
    window.addEventListener("pagehide", storeDrafts);
    return () => window.removeEventListener("pagehide", storeDrafts);
  }, []);
  const change = useCallback(
    (next: Partial<Draft> | ((draft: Draft) => Partial<Draft>)) => {
      const last = readDraft(key, empty) ?? empty;
      const draft = { ...last, ...(typeof next === "function" ? next(last) : next) };
      writeDraft(key, draft);
      setShown({ key, draft });
    },
    [key, empty],
  );
  const forget = useCallback(() => writeDraft(key, null), [key]);
  return [current.draft, change, forget];
}
