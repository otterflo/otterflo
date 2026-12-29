import { useState } from "react";
import { vi } from "vitest";
import type { AgentEntry } from "@/lib/agents";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { ApiError } from "@/lib/http/errors";
import { placesQuery, runOrderQuery } from "@/features/run-locations/api";
import type { Place } from "@/features/run-locations/types";
import { myMacsQuery } from "@/features/runners/macs-api";
import { agentSettingsQuery, modelProvidersQuery, workspaceAgentsQuery } from "@/features/settings/api";
import { meSettingsQuery } from "@/features/settings/me-settings";
import { projectsQuery } from "@/features/tasks/queries";
import type { ChatFocus } from "../focus-api";
import { useChatComposer, type ChatComposer, type ChatComposerOptions, type ComposerSubmit } from "../use-chat-composer";
import { useOpenChat } from "../use-open-chat";
import { ALEX, chat, hookValue, message, scene, type Scene } from "./open-chat-fixtures";

/*
 * The message box without a browser: a workspace where everything it picks from has loaded, an API
 * that answers and remembers what it was asked, and the box as it is drawn there. A test draws it once
 * more after the person did something, as the page would: what they wrote and picked is kept outside
 * the box. The test file replaces `useTreeState` and `useNavigate`, which need a browser.
 */

/** What this device keeps between page loads. */
export const memory = new Map<string, string>();

/** A device with nothing stored on it, for every test. */
export function freshDevice(): void {
  memory.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  });
}

export const agent = (change: Partial<AgentEntry> & Pick<AgentEntry, "id" | "name">): AgentEntry => ({
  kind: "coding",
  logo: change.id,
  builtIn: false,
  available: true,
  unavailableReason: null,
  enabled: true,
  personalSignIn: false,
  models: [],
  modelProviders: [],
  ...change,
});
export const AGENTS = [
  agent({
    id: "otterflo",
    name: "Otterflo",
    kind: "builtin",
    logo: null,
    builtIn: true,
    models: [
      { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", provider: "anthropic" },
      { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", provider: "openai" },
    ],
    modelProviders: ["anthropic", "openai"],
  }),
  agent({ id: "codex", name: "Codex" }),
];
export const SONNET = { provider: "anthropic", id: "claude-sonnet-5-5" };
export const GPT = { provider: "openai", id: "gpt-6.2-sol" };

/** The folders of the sample tree (@/test/fixtures) a chat can work in: a team's, and a project in it. */
export const MARKETING: ChatFocus = { kind: "team", id: "m", name: "Marketing", path: "/Marketing", teamId: "team-marketing" };
export const LAUNCH: ChatFocus = { kind: "project", id: "m-launch", name: "Launch", path: "/Marketing/Launch", teamId: "team-marketing" };

const place = (where: string, kind: Place["kind"], name: string): Place => ({
  where,
  kind,
  name,
  billing: { model: kind === "server" ? "plan" : "keys", compute: kind === "cloud" ? "otterflo" : "own" },
  state: "ready",
  agents: ["otterflo", "codex"],
  reason: null,
});
/** A team's runner, on the workspace's keys, and a server of Alex's own, on Alex's plan. */
export const BUILD_BOX = "runner:5b2e0c74-8f3a-4c0a-9c5e-4c1a9b3d2e33";
export const ALEX_SERVER = "server:4a1d9b63-7e2f-4b9f-8b4d-3b0f8a2c1d22";
const PLACES = [place("cloud", "cloud", "Otterflo cloud"), place(BUILD_BOX, "runner", "Acme build box"), place(ALEX_SERVER, "server", "alex-server")];

export interface WorkspaceChange {
  agents?: AgentEntry[];
  /** What the server's messages take beside words, files and an agent. Unset: an older server, which says nothing about it. */
  messageFields?: string[];
}

/** Alex's workspace with everything the box picks from loaded: two agents, two models, three places, a team's folder and a project. */
export function workspace({ agents = AGENTS, messageFields }: WorkspaceChange = {}): Scene {
  const at = scene();
  const { client, workspaceId } = at;
  client.setQueryData(workspaceAgentsQuery(workspaceId).queryKey, agents);
  client.setQueryData(agentSettingsQuery(workspaceId).queryKey, {
    defaultAgent: "otterflo",
    defaultModel: SONNET,
    defaultBudget: { maxCostCents: 500, maxMinutes: 30 },
    maxRunMode: "auto",
    permissionModes: ["auto", "ask"],
    ...(messageFields ? { messageFields } : {}),
  });
  client.setQueryData(modelProvidersQuery(workspaceId).queryKey, []);
  client.setQueryData(myMacsQuery(workspaceId).queryKey, []);
  client.setQueryData(meSettingsQuery().queryKey, { suggestToColleagues: true });
  for (const { id } of agents) client.setQueryData(placesQuery(workspaceId, id).queryKey, PLACES);
  client.setQueryData(runOrderQuery(workspaceId).queryKey, { order: [PLACES[0]!], whenItCosts: "wait", whenAway: "move", moveAfterSeconds: 120 });
  client.setQueryData(queryKeys.teams(workspaceId), [{ id: MARKETING.teamId, name: "Marketing", rootId: "m", isGeneral: false, isMember: true } as unknown as Team]);
  client.setQueryData(projectsQuery(workspaceId).queryKey, [{ id: "p-launch", nodeId: "m-launch", name: "Launch", path: "/Marketing/Launch", teamId: MARKETING.teamId }] as never);
  client.setQueryData(queryKeys.chats(workspaceId), []);
  return at;
}

/** What the person picked before, on this device. */
export const remember = (at: Scene, picks: Record<string, unknown>) => {
  for (const [name, value] of Object.entries(picks)) memory.set(`otterflo.chats.${name}.${at.workspaceId}`, JSON.stringify(value));
};

/** Answers the API's requests, by "METHOD path" with the workspace's id left out, and keeps them in the order they came. */
export function server(at: Scene, answers: Record<string, (body: unknown) => unknown> = {}) {
  const asked: unknown[][] = [];
  const usual: typeof answers = {
    "POST /v1/workspaces/:id/chats": (body) => ({ ...chat(at, { id: "chat-new", title: (body as { title?: string }).title ?? null }), focus: null }),
  };
  vi.spyOn(api, "request").mockImplementation(async (method: string, path: string, body?: unknown) => {
    const route = `${method} ${path.replace(at.workspaceId, ":id")}`;
    asked.push(body === undefined ? [route] : [route, body]);
    const answer = answers[route] ?? usual[route];
    if (answer) return answer(body) as never;
    // A message as the API saves it; one that starts no run, so nothing is followed.
    const { content = "" } = (body ?? {}) as { content?: string };
    return message({ id: `m-${asked.length}`, chatId: /chats\/([^/]+)/.exec(path)?.[1] ?? "chat-1", content }) as never;
  });
  return asked;
}

export const refuse = (status: number, code: string, words: string, details: Record<string, unknown> = {}) => () => {
  throw new ApiError("api", status, code, words, { error: { code, message: words, ...details } });
};

/** An answer the test gives when it wants to. */
export function later<T>(): { answer: () => Promise<T>; give: (value: T) => void; fail: (error: Error) => void } {
  let give: (value: T) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    give = resolve;
    fail = reject;
  });
  return { answer: () => promise, give, fail };
}

/** The chat panel's box in a chat (null: one that doesn't exist yet), and what it told the screen, in order. */
export function boxIn(at: Scene, chatId: string | null, change: Partial<ChatComposerOptions> = {}): { box: ChatComposer; heard: string[] } {
  const heard: string[] = [];
  const box = hookValue(at, () =>
    useChatComposer({
      workspaceId: at.workspaceId,
      chat: useOpenChat(at.workspaceId, chatId),
      onChatMade: (made) => heard.push(`made ${made}`),
      onSending: (to) => heard.push(`sending in ${to}`),
      onSent: () => heard.push("sent"),
      inPanel: true,
      ...change,
    }),
  );
  return { box, heard };
}

/** What makes a box Home's, or another one away from the chat panel. */
export const AWAY: Partial<ChatComposerOptions> = { chat: null, inPanel: false };
export const HOME: Partial<ChatComposerOptions> = { ...AWAY, draft: "home" };

/** Where a box is for a turn, and what the person does there. */
export interface Turn {
  workspaceId?: string;
  chatId?: string | null;
  /** What the page beside the box says there. */
  page?: Pick<ChatComposerOptions, "about" | "focusId">;
  then?: (box: ChatComposer) => void;
}

/** One box that stays on screen while the person goes from place to place: what it answered in each, and what it told the screen. */
export function boxGoing(at: Scene, turns: Turn[], change: Partial<ChatComposerOptions> = {}): { boxes: ChatComposer[]; heard: string[] } {
  const boxes: ChatComposer[] = [];
  const heard: string[] = [];
  hookValue(at, () => {
    const [turn, setTurn] = useState(0);
    const { workspaceId = at.workspaceId, chatId = null, page, then } = turns[turn]!;
    boxes[turn] = useChatComposer({
      workspaceId,
      chat: useOpenChat(workspaceId, chatId),
      onChatMade: (made) => heard.push(`made ${made}`),
      onSent: () => heard.push("sent"),
      inPanel: true,
      ...change,
      ...page,
    });
    if (turn === turns.length - 1) return;
    then?.(boxes[turn]!);
    setTurn(turn + 1);
  });
  return { boxes, heard };
}

/** Picks a row of the model picker: an agent, or one of its models. */
export function pickRow(box: ChatComposer, key: string): void {
  const { picker } = box.composer;
  picker.onPick(picker.rows.find((row) => row.key === key)!);
}

export const words = (content: string, change: Partial<ComposerSubmit> = {}): ComposerSubmit => ({ content, attachments: [], ...change });

/** The people of a chat that isn't Alex's alone, as the API lists them. */
export const people = (...others: Array<{ userId: string; name: string; access?: "reply" | "view" }>) => ({
  creator: { ...ALEX, image: null },
  members: others.map(({ userId, name, access = "reply" }) => ({ userId, name, image: null, access, addedBy: null, addedAt: "2026-11-22T09:00:00.000Z" })),
});
