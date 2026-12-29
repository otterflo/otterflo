/*
 * Memory through the product API (contracts/memory.md, "REST"). Every route is behind one client;
 * tests and the dev galleries put the local fake (./dev/fake-client.ts) in its place with
 * `setMemoryClient`.
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type {
  AddMemoryInput,
  EditMemoryInput,
  ForgottenMemory,
  Memory,
  MemoryNote,
  MemoryPart,
  MemoryScope,
  MemorySettings,
  MemorySettingsPatch,
  MemorySuggestion,
  MemoryTarget,
  RecentMemory,
  WorkspaceMemoryFile,
} from "./types";

export interface PartsFilter {
  scope?: MemoryScope;
  teamId?: string;
  projectId?: string;
  past?: boolean;
  q?: string;
}

export interface ShareResult {
  status: "added" | "suggested";
  memory?: Memory;
  suggestion?: MemorySuggestion;
}

export interface WorkspaceMemoryVersion {
  version: number;
  content: string;
  reason: string | null;
  restoredFrom: number | null;
  createdAt: string;
  createdBy: { userId: string | null; name: string };
}

/** Every memory route, as the web app calls it. */
export interface MemoryClient {
  parts(workspaceId: string, filter?: PartsFilter): Promise<{ parts: MemoryPart[] }>;
  get(workspaceId: string, memoryId: string): Promise<Memory>;
  add(workspaceId: string, input: AddMemoryInput): Promise<Memory>;
  edit(workspaceId: string, memoryId: string, input: EditMemoryInput): Promise<Memory>;
  recent(workspaceId: string, days?: number): Promise<{ items: RecentMemory[] }>;
  forget(workspaceId: string, memoryId: string): Promise<{ id: string; forgottenAt: string; restoreUntil: string }>;
  keep(workspaceId: string, memoryId: string): Promise<Memory>;
  restore(workspaceId: string, memoryId: string): Promise<Memory>;
  share(workspaceId: string, memoryId: string, target?: MemoryTarget): Promise<ShareResult>;
  forgotten(workspaceId: string, filter?: Omit<PartsFilter, "past" | "q">): Promise<{ items: ForgottenMemory[] }>;
  forgetAll(workspaceId: string, input: MemoryTarget & { count: number }): Promise<{ forgotten: number }>;
  suggestions(workspaceId: string, status?: "pending"): Promise<MemorySuggestion[]>;
  suggest(workspaceId: string, input: MemoryTarget & { text: string; replaces?: string; reason?: string }): Promise<MemorySuggestion>;
  addSuggestion(workspaceId: string, suggestionId: string, edits?: { text?: string }): Promise<Memory>;
  dismissSuggestion(workspaceId: string, suggestionId: string): Promise<void>;
  inbox(workspaceId: string): Promise<MemorySuggestion[]>;
  settings(workspaceId: string): Promise<MemorySettings>;
  patchSettings(workspaceId: string, patch: MemorySettingsPatch): Promise<MemorySettings>;
  workspaceFile(workspaceId: string): Promise<WorkspaceMemoryFile>;
  putWorkspaceFile(workspaceId: string, content: string, baseVersion: number): Promise<WorkspaceMemoryFile>;
  workspaceVersions(workspaceId: string): Promise<WorkspaceMemoryVersion[]>;
  restoreWorkspace(workspaceId: string, version: number): Promise<WorkspaceMemoryFile>;
  chatNotes(chatId: string, since?: string): Promise<MemoryNote[]>;
  /** Task IDs are unique within a workspace only, so the task's workspace goes with them. */
  taskNotes(taskId: string, workspaceId: string, since?: string): Promise<MemoryNote[]>;
}

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const id = (value: string) => encodeURIComponent(value);

function query(values: Record<string, string | number | boolean | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== "" && value !== false) params.set(key, String(value));
  const text = params.toString();
  return text ? `?${text}` : "";
}

export const httpMemoryClient: MemoryClient = {
  parts: (w, filter = {}) => api.request("GET", `${ws(w)}/memory${query({ ...filter })}`),
  get: (w, m) => api.request("GET", `${ws(w)}/memory/${id(m)}`),
  add: (w, input) => api.request("POST", `${ws(w)}/memory`, input),
  edit: (w, m, input) => api.request("PATCH", `${ws(w)}/memory/${id(m)}`, input),
  recent: (w, days = 7) => api.request("GET", `${ws(w)}/memory/recent${query({ days })}`),
  forget: (w, m) => api.request("POST", `${ws(w)}/memory/${id(m)}/forget`, {}),
  keep: (w, m) => api.request("POST", `${ws(w)}/memory/${id(m)}/keep`, {}),
  restore: (w, m) => api.request("POST", `${ws(w)}/memory/${id(m)}/restore`, {}),
  share: (w, m, target) => api.request("POST", `${ws(w)}/memory/${id(m)}/share`, target ?? {}),
  forgotten: (w, filter = {}) => api.request("GET", `${ws(w)}/memory/forgotten${query({ ...filter })}`),
  forgetAll: (w, input) => api.request("POST", `${ws(w)}/memory/forget-all`, input),
  suggestions: (w, status) => api.request("GET", `${ws(w)}/memory/suggestions${query({ status })}`),
  suggest: (w, input) => api.request("POST", `${ws(w)}/memory/suggestions`, input),
  addSuggestion: (w, s, edits = {}) => api.request("POST", `${ws(w)}/memory/suggestions/${id(s)}/add`, edits),
  dismissSuggestion: (w, s) => api.request("POST", `${ws(w)}/memory/suggestions/${id(s)}/dismiss`, {}),
  inbox: (w) => api.request("GET", `${ws(w)}/inbox/memory`),
  settings: (w) => api.request("GET", `${ws(w)}/memory/settings`),
  patchSettings: (w, patch) => api.request("PATCH", `${ws(w)}/memory/settings`, patch),
  workspaceFile: (w) => api.request("GET", `${ws(w)}/memory/workspace/file`),
  putWorkspaceFile: (w, content, baseVersion) => api.request("PUT", `${ws(w)}/memory/workspace/file`, { content, baseVersion }),
  workspaceVersions: (w) => api.request("GET", `${ws(w)}/memory/workspace/versions${query({ limit: 50 })}`),
  restoreWorkspace: (w, version) => api.request("POST", `${ws(w)}/memory/workspace/restore`, { version }),
  chatNotes: (chatId, since) => api.request("GET", `/v1/chats/${id(chatId)}/memory-notes${query({ since })}`),
  taskNotes: (taskId, workspaceId, since) => api.request("GET", `/v1/tasks/${id(taskId)}/memory-notes${query({ workspaceId, since })}`),
};

let override: MemoryClient | null = null;

/** Tests and galleries put their own client in; `null` goes back to the default. */
export function setMemoryClient(client: MemoryClient | null): void {
  override = client;
}

/** The client every screen uses. */
export function memoryClient(): MemoryClient {
  return override ?? httpMemoryClient;
}

// Queries ---------------------------------------------------------------------------------------

export const memoryKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "memory"] as const,
  parts: (workspaceId: string, filter: PartsFilter = {}) => [...memoryKeys.all(workspaceId), "parts", filter] as const,
  recent: (workspaceId: string) => [...memoryKeys.all(workspaceId), "recent"] as const,
  forgotten: (workspaceId: string) => [...memoryKeys.all(workspaceId), "forgotten"] as const,
  suggestions: (workspaceId: string) => [...memoryKeys.all(workspaceId), "suggestions"] as const,
  inbox: (workspaceId: string) => [...memoryKeys.all(workspaceId), "inbox"] as const,
  settings: (workspaceId: string) => [...memoryKeys.all(workspaceId), "settings"] as const,
  workspaceFile: (workspaceId: string) => [...memoryKeys.all(workspaceId), "workspace-file"] as const,
  chatNotes: (chatId: string) => ["chats", chatId, "memory-notes"] as const,
  taskNotes: (taskId: string, workspaceId: string) => ["tasks", workspaceId, taskId, "memory-notes"] as const,
};

/** Every memory file the person can open, with Past filled in (the Guide collapses it). */
export const memoryPartsQuery = (workspaceId: string, filter: PartsFilter = { past: true }) =>
  queryOptions({
    queryKey: memoryKeys.parts(workspaceId, filter),
    queryFn: () => memoryClient().parts(workspaceId, filter),
    staleTime: 15_000,
  });

export const recentMemoryQuery = (workspaceId: string) =>
  queryOptions({ queryKey: memoryKeys.recent(workspaceId), queryFn: () => memoryClient().recent(workspaceId, 7), staleTime: 15_000 });

export const forgottenMemoryQuery = (workspaceId: string) =>
  queryOptions({ queryKey: memoryKeys.forgotten(workspaceId), queryFn: () => memoryClient().forgotten(workspaceId), staleTime: 15_000 });

export const memorySuggestionsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: memoryKeys.suggestions(workspaceId), queryFn: () => memoryClient().suggestions(workspaceId, "pending"), staleTime: 15_000 });

export const memoryInboxQuery = (workspaceId: string) =>
  queryOptions({ queryKey: memoryKeys.inbox(workspaceId), queryFn: () => memoryClient().inbox(workspaceId), staleTime: 15_000 });

export const memorySettingsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: memoryKeys.settings(workspaceId), queryFn: () => memoryClient().settings(workspaceId) });

export const workspaceMemoryFileQuery = (workspaceId: string) =>
  queryOptions({ queryKey: memoryKeys.workspaceFile(workspaceId), queryFn: () => memoryClient().workspaceFile(workspaceId) });

export const chatMemoryNotesQuery = (chatId: string) =>
  queryOptions({ queryKey: memoryKeys.chatNotes(chatId), queryFn: () => memoryClient().chatNotes(chatId), staleTime: 10_000 });

export const taskMemoryNotesQuery = (taskId: string, workspaceId: string) =>
  queryOptions({ queryKey: memoryKeys.taskNotes(taskId, workspaceId), queryFn: () => memoryClient().taskNotes(taskId, workspaceId), staleTime: 10_000 });

/** After any change: every list that shows memories reads again (the Guide, its history, the chat lines). */
export function useMemorySettle(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: memoryKeys.all(workspaceId) });
    void queryClient.invalidateQueries({ predicate: (query) => query.queryKey.at(-1) === "memory-notes" });
  };
}

/**
 * A mutation on the memory client that refreshes every memory list after it. What `says` tells the person
 * comes also when they have left the page meanwhile, which callbacks given to `mutate` don't.
 */
export function useMemoryMutation<TInput, TResult>(workspaceId: string, run: (client: MemoryClient, input: TInput) => Promise<TResult>, says: { onSuccess?: () => void; onError?: (error: Error) => void } = {}) {
  const settle = useMemorySettle(workspaceId);
  return useMutation({ mutationFn: (input: TInput) => run(memoryClient(), input), ...says, onSettled: settle });
}
