/*
 * Skills through the product API (contracts/skills.md, "REST"). Every route is behind one client;
 * tests and galleries put the local fake (./dev/fake-client.ts) in its place with `setSkillsClient`.
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { env } from "@/env";
import { api } from "@/lib/api";
import { errorFromResponse, networkError } from "@/lib/http/errors";
import type {
  NewSkillInput,
  SkillCatalog,
  Skill,
  SkillChange,
  SkillDetail,
  SkillImport,
  SkillNote,
  SkillPart,
  SkillPatch,
  SkillScope,
  SkillSettings,
  SkillSettingsPatch,
  SkillState,
  SkillTarget,
  SkillUse,
  SkillVersion,
} from "./types";

export interface SkillsFilter {
  scope?: SkillScope;
  teamId?: string;
  projectId?: string;
  q?: string;
  state?: SkillState;
}

/** A folder or a `.zip` from the person's computer: each file with its path inside what they picked. */
export interface UploadInput extends SkillTarget {
  zip?: Blob & { name?: string };
  files?: { path: string; file: Blob }[];
}

/** Every skills route, as the web app calls it. */
export interface SkillsClient {
  parts(workspaceId: string, filter?: SkillsFilter): Promise<{ parts: SkillPart[] }>;
  get(workspaceId: string, skillId: string): Promise<SkillDetail>;
  uses(workspaceId: string, skillId: string, options?: { limit?: number; before?: string }): Promise<{ uses: SkillUse[] }>;
  versions(workspaceId: string, skillId: string): Promise<{ versions: SkillVersion[] }>;
  create(workspaceId: string, input: NewSkillInput): Promise<Skill>;
  patch(workspaceId: string, skillId: string, patch: SkillPatch): Promise<Skill>;
  turnOff(workspaceId: string, skillId: string, reason?: string): Promise<Skill>;
  turnOn(workspaceId: string, skillId: string, reason?: string): Promise<Skill>;
  restore(workspaceId: string, skillId: string, version: number): Promise<Skill>;
  remove(workspaceId: string, skillId: string): Promise<void>;
  recent(workspaceId: string, days?: number): Promise<{ items: SkillChange[] }>;
  importGithub(workspaceId: string, input: SkillTarget & { repo: string; path?: string; ref?: string }): Promise<{ importId: string }>;
  upload(workspaceId: string, input: UploadInput): Promise<{ importId: string }>;
  importStatus(workspaceId: string, importId: string): Promise<SkillImport>;
  /** Otterflo's verified skills (contracts/skills-catalog.md), with the copy the caller can open. */
  catalog(workspaceId: string): Promise<SkillCatalog>;
  /** Copies a verified skill into a place (the workspace's own by default). */
  addFromCatalog(workspaceId: string, catalogId: string, target?: SkillTarget): Promise<Skill>;
  checkUpdate(workspaceId: string, skillId: string): Promise<{ upToDate: true } | { upToDate?: false; diff: string; version: string }>;
  update(workspaceId: string, skillId: string, version: string): Promise<Skill>;
  settings(workspaceId: string): Promise<SkillSettings>;
  patchSettings(workspaceId: string, patch: SkillSettingsPatch): Promise<SkillSettings>;
  chatNotes(chatId: string): Promise<SkillNote[]>;
  taskNotes(taskId: string, workspaceId: string): Promise<SkillNote[]>;
}

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const id = (value: string) => encodeURIComponent(value);

function query(values: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== "") params.set(key, String(value));
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Multipart, which the JSON client doesn't send: the same cookie and errors. */
async function postForm<T>(path: string, form: FormData): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${env.apiUrl.replace(/\/+$/, "")}${path}`, { method: "POST", credentials: "include", headers: { Accept: "application/json" }, body: form });
  } catch (cause) {
    throw networkError("api", cause);
  }
  if (!response.ok) throw await errorFromResponse("api", response);
  return (await response.json()) as T;
}

export const httpSkillsClient: SkillsClient = {
  parts: (w, filter = {}) => api.request("GET", `${ws(w)}/skills${query({ ...filter })}`),
  get: (w, s) => api.request("GET", `${ws(w)}/skills/${id(s)}`),
  uses: (w, s, options = {}) => api.request("GET", `${ws(w)}/skills/${id(s)}/uses${query({ limit: options.limit, before: options.before })}`),
  versions: (w, s) => api.request("GET", `${ws(w)}/skills/${id(s)}/versions`),
  create: (w, input) => api.request("POST", `${ws(w)}/skills`, input),
  patch: (w, s, patch) => api.request("PATCH", `${ws(w)}/skills/${id(s)}`, patch),
  turnOff: (w, s, reason) => api.request("POST", `${ws(w)}/skills/${id(s)}/turn-off`, reason ? { reason } : {}),
  turnOn: (w, s, reason) => api.request("POST", `${ws(w)}/skills/${id(s)}/turn-on`, reason ? { reason } : {}),
  restore: (w, s, version) => api.request("POST", `${ws(w)}/skills/${id(s)}/restore`, { version }),
  remove: (w, s) => api.request("DELETE", `${ws(w)}/skills/${id(s)}`),
  recent: (w, days = 7) => api.request("GET", `${ws(w)}/skills/recent${query({ days })}`),
  importGithub: (w, { repo, path, ref, ...target }) => api.request("POST", `${ws(w)}/skills/import`, { from: { github: { repo, path, ref } }, ...target }),
  upload: (w, input) => {
    const form = new FormData();
    form.set("scope", input.scope);
    if (input.teamId) form.set("teamId", input.teamId);
    if (input.projectId) form.set("projectId", input.projectId);
    if (input.zip) form.set("file", input.zip, input.zip.name ?? "skills.zip");
    for (const entry of input.files ?? []) form.append("files[]", entry.file, entry.path);
    return postForm(`${ws(w)}/skills/upload`, form);
  },
  importStatus: (w, importId) => api.request("GET", `${ws(w)}/skills/imports/${id(importId)}`),
  catalog: (w) => api.request("GET", `${ws(w)}/skills/catalog`),
  addFromCatalog: (w, catalogId, target = { scope: "workspace" }) => api.request("POST", `${ws(w)}/skills/catalog/${id(catalogId)}/add`, target),
  checkUpdate: (w, s) => api.request("POST", `${ws(w)}/skills/${id(s)}/check-update`, {}),
  update: (w, s, version) => api.request("POST", `${ws(w)}/skills/${id(s)}/update`, { version }),
  settings: (w) => api.request("GET", `${ws(w)}/skills/settings`),
  patchSettings: (w, patch) => api.request("PATCH", `${ws(w)}/skills/settings`, patch),
  chatNotes: (chatId) => api.request("GET", `/v1/chats/${id(chatId)}/skill-notes`),
  taskNotes: (taskId, workspaceId) => api.request("GET", `/v1/tasks/${id(taskId)}/skill-notes${query({ workspaceId })}`),
};

let override: SkillsClient | null = null;

/** Tests and galleries put their own client in; `null` goes back to the default. */
export function setSkillsClient(client: SkillsClient | null): void {
  override = client;
}

/** The client every screen uses. */
export function skillsClient(): SkillsClient {
  return override ?? httpSkillsClient;
}

// Queries ---------------------------------------------------------------------------------------

export const skillKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "skills"] as const,
  parts: (workspaceId: string, filter: SkillsFilter = {}) => [...skillKeys.all(workspaceId), "parts", filter] as const,
  detail: (workspaceId: string, skillId: string) => [...skillKeys.all(workspaceId), "skill", skillId] as const,
  uses: (workspaceId: string, skillId: string) => [...skillKeys.detail(workspaceId, skillId), "uses"] as const,
  versions: (workspaceId: string, skillId: string) => [...skillKeys.detail(workspaceId, skillId), "versions"] as const,
  recent: (workspaceId: string) => [...skillKeys.all(workspaceId), "recent"] as const,
  settings: (workspaceId: string) => [...skillKeys.all(workspaceId), "settings"] as const,
  catalog: (workspaceId: string) => [...skillKeys.all(workspaceId), "catalog"] as const,
  importStatus: (workspaceId: string, importId: string) => [...skillKeys.all(workspaceId), "import", importId] as const,
  chatNotes: (chatId: string) => ["chats", chatId, "skill-notes"] as const,
  taskNotes: (taskId: string, workspaceId: string) => ["tasks", workspaceId, taskId, "skill-notes"] as const,
};

export const skillPartsQuery = (workspaceId: string, filter: SkillsFilter = {}) =>
  queryOptions({ queryKey: skillKeys.parts(workspaceId, filter), queryFn: () => skillsClient().parts(workspaceId, filter), staleTime: 15_000 });

export const skillQuery = (workspaceId: string, skillId: string) =>
  queryOptions({ queryKey: skillKeys.detail(workspaceId, skillId), queryFn: () => skillsClient().get(workspaceId, skillId) });

export const skillUsesQuery = (workspaceId: string, skillId: string) =>
  queryOptions({ queryKey: skillKeys.uses(workspaceId, skillId), queryFn: () => skillsClient().uses(workspaceId, skillId, { limit: 20 }) });

export const skillVersionsQuery = (workspaceId: string, skillId: string) =>
  queryOptions({ queryKey: skillKeys.versions(workspaceId, skillId), queryFn: () => skillsClient().versions(workspaceId, skillId) });

export const recentSkillsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: skillKeys.recent(workspaceId), queryFn: () => skillsClient().recent(workspaceId, 7), staleTime: 15_000 });

export const skillSettingsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: skillKeys.settings(workspaceId), queryFn: () => skillsClient().settings(workspaceId) });

/** The verified skills: the cloud's list caches for 10 minutes on the server, so a minute here. */
export const skillCatalogQuery = (workspaceId: string) =>
  queryOptions({ queryKey: skillKeys.catalog(workspaceId), queryFn: () => skillsClient().catalog(workspaceId), staleTime: 60_000, retry: false });

export const chatSkillNotesQuery = (chatId: string) =>
  queryOptions({ queryKey: skillKeys.chatNotes(chatId), queryFn: () => skillsClient().chatNotes(chatId), staleTime: 10_000 });

export const taskSkillNotesQuery = (taskId: string, workspaceId: string) =>
  queryOptions({ queryKey: skillKeys.taskNotes(taskId, workspaceId), queryFn: () => skillsClient().taskNotes(taskId, workspaceId), staleTime: 10_000 });

/** After any change: every list that shows skills reads again (the Guide, the page, the chat lines). */
export function useSkillsSettle(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: skillKeys.all(workspaceId) });
    void queryClient.invalidateQueries({ predicate: (query) => query.queryKey.at(-1) === "skill-notes" });
  };
}

/** A mutation on the skills client that refreshes every skills list after it. */
export function useSkillsMutation<TInput, TResult>(workspaceId: string, run: (client: SkillsClient, input: TInput) => Promise<TResult>) {
  const settle = useSkillsSettle(workspaceId);
  return useMutation({ mutationFn: (input: TInput) => run(skillsClient(), input), onSettled: settle });
}
