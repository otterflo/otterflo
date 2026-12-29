import { type InfiniteData, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { queryKeys } from "@/lib/api/queries";
import type { Chat, Message } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { chatKeys } from "../api";
import { runsStore } from "../use-runs";

/*
 * A chat's hooks and parts without a browser: a workspace of its own per test (the queue and the
 * runs store are kept per workspace for the page's life), a cache filled by hand, and one render on
 * the server. Effects don't run there, so a hook answers with what it knows on its first render.
 */

export const ALEX = { userId: "u-alex", name: "Alex Morgan" };
export const SAM = { userId: "u-sam", name: "Sam Taylor" };

let workspaces = 0;

export interface Scene {
  active: ActiveWorkspace;
  workspaceId: string;
  client: QueryClient;
}

/** Alex in a fresh workspace, with an empty cache: what is put in it never goes stale, and an error put in it stays. */
export function scene(role: "owner" | "admin" | "member" = "member"): Scene {
  const workspaceId = `ws-scene-${++workspaces}`;
  const workspace = { id: workspaceId, name: "Acme", slug: "acme", role };
  return {
    workspaceId,
    active: {
      me: { user: { id: ALEX.userId, name: ALEX.name, email: "alex@acme.example", image: null }, workspaces: [workspace], activeWorkspaceId: workspaceId },
      workspace,
    },
    client: new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false, retryOnMount: false } } }),
  };
}

/** The markup of something drawn in the scene. */
export function markup({ active, client }: Scene, element: ReactElement): string {
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: active }, element)));
}

/** What a hook answers in the scene. */
export function hookValue<T>(at: Scene, useHook: () => T): T {
  const answers: T[] = [];
  const Probe = () => {
    answers.push(useHook());
    return null;
  };
  markup(at, createElement(Probe));
  return answers.at(-1)!;
}

export function chat(at: Scene, change: Partial<Chat> = {}): Chat {
  return {
    id: "chat-1",
    workspaceId: at.workspaceId,
    title: "Launch plan",
    createdBy: ALEX.userId,
    access: "owner",
    memberCount: 0,
    createdAt: "2026-11-22T09:00:00.000Z",
    updatedAt: "2026-11-22T09:00:00.000Z",
    ...change,
  };
}

export function message(change: Partial<Message> & Pick<Message, "id">): Message {
  return {
    chatId: "chat-1",
    role: "user",
    content: "Draft the launch email",
    attachments: [],
    author: { userId: ALEX.userId, agent: null, name: ALEX.name },
    runId: null,
    createdAt: "2026-11-22T09:00:00.000Z",
    ...change,
  };
}

/** Puts the chat and its newest messages in the scene's cache, as if they had loaded. */
export function loaded(at: Scene, held: Chat, messages: Message[]): void {
  at.client.setQueryData(queryKeys.chat(held.id), held);
  at.client.setQueryData<InfiniteData<Message[], string | null>>(chatKeys.messagePages(held.id), { pages: [messages], pageParams: [null] });
}

/** A run at work in the chat, started by `person`. */
export function working(at: Scene, runId: string, person: { userId: string; name: string } = ALEX, chatId = "chat-1"): void {
  runsStore(at.workspaceId, at.client).seed(runId, {
    agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" },
    startedBy: person,
    kind: "chat",
    chatId,
    taskId: null,
    workspaceId: at.workspaceId,
  });
}
