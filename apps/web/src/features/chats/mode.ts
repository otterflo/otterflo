import { useCallback, useEffect, useMemo, useState } from "react";
import { isStringArray, readStored, writeStored } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
import { ownPlan } from "@/features/run-locations/choices";
import { PLAN_FIRST_ELSEWHERE, withPlanFirst } from "./plan-first";

/*
 * The composer's mode (./mode-chip.tsx; contracts/agent-runs.md, "Plan first" and "Permission
 * mode"): how a message's run goes about changes. Auto, the default, works on its own and asks
 * before anything destructive; Ask asks before each change; Plan first plans and waits for the
 * person's approval. Kept per chat on this device, as Plan first was: a new chat keeps the mode
 * once its first message makes it. Plain functions, tested in __tests__/mode.test.ts.
 */

export type ChatMode = "auto" | "ask" | "plan_first";

export const CHAT_MODES: readonly ChatMode[] = ["auto", "ask", "plan_first"];

export const MODE_LABELS: Record<ChatMode, string> = { auto: "Auto", ask: "Ask", plan_first: "Plan first" };

/** One line under each mode in its menu. */
export const MODE_HINTS: Record<ChatMode, string> = {
  auto: "Works on its own and asks before anything destructive.",
  ask: "Asks before each change.",
  plan_first: "Plans first and waits for your approval before it changes anything.",
};

/** What the composer needs to know about the modes where the message's run goes. */
export interface ModeContext {
  /** Where the run goes, as a start names it (`mac:<id>`, `runner:<id>`, `auto`), or null for Otterflo cloud. */
  where: string | null | undefined;
  /** The API takes `agent.permissionMode: "ask"` (`takesAsk`); without it Ask isn't offered at all. */
  askSupported: boolean;
}

/**
 * The modes the menu offers: Ask only where the server takes it (the API refuses a field it
 * doesn't know, so it is left out there rather than shown off).
 */
export function offeredModes(context: Pick<ModeContext, "askSupported">): ChatMode[] {
  return CHAT_MODES.filter((mode) => mode !== "ask" || context.askSupported);
}

/**
 * Why a mode can't run where the message's run goes, or null. Auto and Ask run everywhere a run
 * can go; Plan first not on a person's own Mac, server or cloud machine.
 */
export function modeBlocked(mode: ChatMode, context: ModeContext): string | null {
  return mode === "plan_first" && ownPlan(context.where) ? PLAN_FIRST_ELSEWHERE : null;
}

/** The mode a message goes with: the one picked while it's offered and can run there, else Auto. */
export function effectiveMode(picked: ChatMode, context: ModeContext): ChatMode {
  return offeredModes(context).includes(picked) && !modeBlocked(picked, context) ? picked : "auto";
}

/** The fields a mode adds to a message's `agent`: Auto adds none, Ask `permissionMode`, Plan first `planFirst`. */
export interface ModeInput {
  planFirst?: true;
  permissionMode?: "ask";
}

/** The message's mode fields for the mode picked, left out where it can't run (the run goes in Auto then). */
export function modeInput(picked: ChatMode, context: ModeContext): ModeInput {
  const mode = effectiveMode(picked, context);
  if (mode === "plan_first") return { planFirst: true };
  if (mode === "ask") return { permissionMode: "ask" };
  return {};
}

/**
 * Whether the API takes Ask: its agent settings list it in `permissionModes` (contracts/agent-runs.md,
 * "Ask"). Older servers leave the field out, and refuse a message with `permissionMode` (400).
 */
export function takesAsk(settings: { permissionModes?: readonly string[] | null } | null | undefined): boolean {
  return Boolean(settings?.permissionModes?.includes("ask"));
}

/** The chats with a mode other than Auto, on this device: Plan first's list (kept from before modes) and Ask's. */
export interface ModeLists {
  planFirst: readonly string[];
  ask: readonly string[];
}

/** A chat's mode as this device keeps it. */
export function modeOfChat(lists: ModeLists, chatId: string): ChatMode {
  if (lists.planFirst.includes(chatId)) return "plan_first";
  if (lists.ask.includes(chatId)) return "ask";
  return "auto";
}

/** The lists with a chat's mode set: in one list at most, the newest 200 in each. */
export function withChatMode(lists: ModeLists, chatId: string, mode: ChatMode): { planFirst: string[]; ask: string[] } {
  return {
    planFirst: withPlanFirst(lists.planFirst, chatId, mode === "plan_first"),
    ask: withPlanFirst(lists.ask, chatId, mode === "ask"),
  };
}

/** A mode read from somewhere else (a stored value, a menu's value). */
export function isChatMode(value: unknown): value is ChatMode {
  return typeof value === "string" && (CHAT_MODES as readonly string[]).includes(value);
}

/**
 * The mode for the chat in view: stored per chat, or held here for a new chat until its first
 * message makes it (`keep` then stores it for the new chat). Plan first keeps the key it had as a
 * toggle, so chats that had it on still do.
 */
export function useChatMode(workspaceId: string, chatId: string | null): { mode: ChatMode; onChange: (mode: ChatMode) => void; keep: (chatId: string, mode: ChatMode) => void } {
  const planKey = personKey(`otterflo.chats.planFirst.${workspaceId}`);
  const askKey = personKey(`otterflo.chats.ask.${workspaceId}`);
  const read = useCallback((): ModeLists => ({ planFirst: readStored(planKey, [], isStringArray), ask: readStored(askKey, [], isStringArray) }), [planKey, askKey]);
  const [lists, setLists] = useState<ModeLists>(read);
  useEffect(() => setLists(read()), [read]);
  const [fresh, setFresh] = useState<ChatMode>("auto");
  useEffect(() => setFresh("auto"), [chatId]);
  const set = useCallback(
    (id: string, mode: ChatMode) =>
      setLists((previous) => {
        const next = withChatMode(previous, id, mode);
        writeStored(planKey, next.planFirst.length ? next.planFirst : undefined);
        writeStored(askKey, next.ask.length ? next.ask : undefined);
        return next;
      }),
    [planKey, askKey],
  );
  return useMemo(
    () => ({
      mode: chatId ? modeOfChat(lists, chatId) : fresh,
      onChange: (mode: ChatMode) => (chatId ? set(chatId, mode) : setFresh(mode)),
      keep: (id: string, mode: ChatMode) => {
        if (mode !== "auto") set(id, mode);
      },
    }),
    [chatId, lists, fresh, set],
  );
}
