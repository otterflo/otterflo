/**
 * Who Home welcomes, and until when. Three kinds of people see "Welcome to Acme" and a few first things
 * to ask for: those who set the company up, somebody who has just joined, and everybody in a workspace
 * with nothing in it.
 */
import type { Chat, WorkspaceRole } from "@/lib/api/types";
import { pathOf, type TreeState } from "@/lib/tree/tree-state";
import type { OnboardingState } from "./types";

export type FirstDay =
  /** A new company: three things that fit it, and what is left to set up. */
  | "company"
  /** Somebody who joined and hasn't been here before. */
  | "joined"
  /** No file, and nothing that changed: Home would have nothing else to show. */
  | "empty";

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long Home helps a new company at most. */
export const FIRST_DAYS_MS = 14 * DAY_MS;

type Setup = Pick<OnboardingState, "createdAt" | "finishedAt" | "knowledge" | "firstResult"> & { company: Pick<OnboardingState["company"], "files"> };

/** When setup ended. One that somebody left in the middle counts from its start. */
const setUpAt = ({ createdAt, finishedAt }: Pick<OnboardingState, "createdAt" | "finishedAt">) => Date.parse(finishedAt ?? createdAt);

export const inFirstDays = (setup: Pick<OnboardingState, "createdAt" | "finishedAt">, now: number) => now - setUpAt(setup) < FIRST_DAYS_MS;

/** Whether they started a chat themselves. Setup made up to two in their name. */
export function startedChat(setup: Setup, chats: ReadonlyArray<Pick<Chat, "id" | "createdBy">>, me: string): boolean {
  return chats.some(({ id, createdBy }) => createdBy === me && id !== setup.knowledge.chatId && id !== setup.firstResult.chatId);
}

/** How soon after a new team folder setup has put its first pages in it. */
const FIRST_PAGES_MS = 60_000;

/**
 * Whether somebody, or the person `who`, brought in a file since setup. What setup wrote carries that
 * person's name too, and an agent may still be writing the company's pages, so neither counts.
 */
export function broughtFile(setup: Setup, files: TreeState, who?: string): boolean {
  const since = setUpAt(setup);
  for (const { id, kind, rootId, createdAt, updatedBy } of files.nodes.values()) {
    // Without a time of its own it is an old file that came back.
    if (kind !== "file" || !createdAt || Date.parse(createdAt) <= since) continue;
    if (updatedBy.agent || (who && updatedBy.userId !== who)) continue;
    // Somebody can leave setup after it has made their team folders: the pages those came with are its own too.
    const folderMade = setup.finishedAt ? undefined : files.nodes.get(rootId)?.createdAt;
    if (folderMade && Date.parse(createdAt) - Date.parse(folderMade) < FIRST_PAGES_MS) continue;
    if (!setup.company.files.includes(pathOf(files, id) ?? "")) return true;
  }
  return false;
}

export interface FirstDayFacts {
  role: WorkspaceRole;
  /** The person reading. */
  me: string;
  now: number;
  /** For owners and admins: the company's setup, or null where nobody made it with one, or long ago. Undefined while that isn't known. */
  setup: Setup | null | undefined;
  /** Every chat they can open, archived ones too. */
  chats: ReadonlyArray<Pick<Chat, "id" | "createdBy">> | undefined;
  files: TreeState;
  /** Whether there is no file and nothing changed. Undefined while that isn't known. */
  nothing: boolean | undefined;
  /** When their last visit ended; null during the first one. */
  since: string | null | undefined;
  /** It was over before, on this device: a chat that is deleted doesn't bring it back. */
  over: boolean;
}

/** What Home welcomes the person with; null when it is their usual Home, undefined while that isn't known. */
export function firstDay({ role, me, now, setup, chats, files, nothing, since, over }: FirstDayFacts): FirstDay | null | undefined {
  if (!over && role !== "member") {
    if (setup === undefined) return undefined;
    if (setup && inFirstDays(setup, now)) {
      if (!chats || !files.loaded) return undefined;
      if (!startedChat(setup, chats, me) && !broughtFile(setup, files, me)) return "company";
    }
  }
  if (nothing) return "empty";
  if (over) return null;
  if (nothing === undefined) return undefined;
  // An owner made the workspace, so they never joined it.
  if (role === "owner") return null;
  if (since === undefined) return undefined;
  if (since !== null) return null;
  if (!chats) return undefined;
  return chats.length === 0 ? "joined" : null;
}
