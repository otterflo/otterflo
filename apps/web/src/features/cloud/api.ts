/**
 * The server's Otterflo Cloud link through the product API (contracts/cloud-services.md, "Product
 * API routes"): the link, a link request and its wait, a pasted key, the services' switches,
 * rotating the key, unlinking and what it stops, and the storage key.
 */
import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { env } from "@/env";
import { api } from "@/lib/api";
import { errorFromResponse, networkError } from "@/lib/http/errors";
import type { CloudLink, CloudServiceName, CloudUses, LinkRequest, StartedLink, StorageKey } from "./types";

/** What a request needs: the app's client by default, a fake in tests. */
export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

const CLOUD = "/v1/server/cloud";
const STORAGE_KEY = "/v1/server/storage-key";

export function createCloudApi(request: Requester) {
  return {
    link: () => request<CloudLink>("GET", CLOUD),
    /** Starts a link: `url` opens in the tab the click opened. */
    start: (services?: CloudServiceName[]) => request<StartedLink>("POST", `${CLOUD}/link`, services ? { services } : {}),
    request: (id: string) => request<LinkRequest>("GET", `${CLOUD}/link/${encodeURIComponent(id)}`),
    cancel: (id: string) => request<void>("DELETE", `${CLOUD}/link/${encodeURIComponent(id)}`),
    paste: (key: string) => request<CloudLink>("PUT", `${CLOUD}/key`, { key }),
    /** A switch. Turning on a service the key lacks answers `{ url }` (202): the account approves it there. */
    setService: (service: CloudServiceName, on: boolean) => request<CloudLink | { url: string }>("PATCH", CLOUD, { services: { [service]: on } }),
    rotate: () => request<CloudLink>("POST", `${CLOUD}/key/rotate`),
    unlink: () => request<void>("DELETE", CLOUD),
    uses: () => request<CloudUses>("GET", `${CLOUD}/uses`),
    storageKey: () => request<StorageKey>("GET", STORAGE_KEY),
    kept: (version: number) => request<StorageKey>("POST", `${STORAGE_KEY}/kept`, { version }),
  };
}

export const cloudApi = createCloudApi((method, path, body) => api.request(method, path, body));

export const cloudKeys = {
  link: ["server", "cloud"] as const,
  request: (id: string) => ["server", "cloud", "link", id] as const,
  uses: ["server", "cloud", "uses"] as const,
  storageKey: ["server", "storage-key"] as const,
};

/** The link, for everyone signed in. It changes from the cloud's side too, so it is read again on focus. */
export const cloudLinkQuery = () =>
  queryOptions({ queryKey: cloudKeys.link, queryFn: () => cloudApi.link(), staleTime: 30_000, refetchOnWindowFocus: true });

export const storageKeyQuery = () => queryOptions({ queryKey: cloudKeys.storageKey, queryFn: () => cloudApi.storageKey(), staleTime: 30_000 });

/** Server admins only. */
export const cloudUsesQuery = () => queryOptions({ queryKey: cloudKeys.uses, queryFn: () => cloudApi.uses(), staleTime: 30_000 });

/** After a change to the link: everything that reads it (the catalog's chips, the models row, GitHub). */
export function invalidateCloud(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: cloudKeys.link });
  void queryClient.invalidateQueries({ queryKey: cloudKeys.storageKey });
  void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === "workspaces" });
}

function useCloudMutation<TInput, TOutput>(mutationFn: (input: TInput) => Promise<TOutput>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (answer) => {
      if (answer && typeof answer === "object" && "mode" in answer) queryClient.setQueryData(cloudKeys.link, answer as unknown as CloudLink);
      invalidateCloud(queryClient);
    },
  });
}

export const usePasteKey = () => useCloudMutation((key: string) => cloudApi.paste(key));
export const useSetService = () => useCloudMutation(({ service, on }: { service: CloudServiceName; on: boolean }) => cloudApi.setService(service, on));
export const useRotateKey = () => useCloudMutation(() => cloudApi.rotate());
export const useUnlink = () => useCloudMutation(() => cloudApi.unlink());

export function useKeptStorageKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (version: number) => cloudApi.kept(version),
    onSuccess: (key) => queryClient.setQueryData(cloudKeys.storageKey, key),
  });
}

/**
 * Downloads the storage key's file (`POST /v1/server/storage-key/export`, `text/plain`): the
 * browser saves it as `otterflo-storage-key.txt`. A sign-in older than 10 minutes answers 403
 * with `reason: "reauthenticate"` (`isReauthenticate`).
 */
export async function downloadStorageKey(fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init)): Promise<void> {
  let response: Response;
  try {
    response = await fetchImpl(`${env.apiUrl}${STORAGE_KEY}/export`, { method: "POST", credentials: "include", headers: { Accept: "text/plain" } });
  } catch (cause) {
    throw networkError("api", cause);
  }
  if (!response.ok) throw await errorFromResponse("api", response);
  const blob = await response.blob();
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = "otterflo-storage-key.txt";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1_000);
}

/** The export's answer for a sign-in older than 10 minutes. */
export function isReauthenticate(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("body" in error)) return false;
  // The API puts an error's details beside its code and message.
  const body = (error as { body?: { error?: { reason?: string } } }).body;
  return body?.error?.reason === "reauthenticate";
}
