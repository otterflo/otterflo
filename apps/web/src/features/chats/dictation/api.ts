import { queryOptions } from "@tanstack/react-query";
import { env } from "@/env";
import { api } from "@/lib/api";
import { errorFromResponse, networkError } from "@/lib/http/errors";
import type { ApiDictationEngine } from "./engine";
import { dictationFileName } from "./mime";

/*
 * Dictation's endpoints (contracts/product-api.md, "Dictation"): whether the workspace transcribes
 * on the server, and a recording sent to be transcribed. Audio is never stored.
 */

export interface DictationInfo {
  /** `server` when the workspace can transcribe on the server; null when it can't (the browser may). */
  engine: ApiDictationEngine;
  /** The longest a dictation may be: 600 (10 minutes). */
  maxSeconds: number;
  /** The largest recording the server takes: 25 MB. */
  maxBytes: number;
}

export interface Transcript {
  text: string;
  seconds: number;
}

export const DEFAULT_MAX_SECONDS = 600;
export const DEFAULT_MAX_BYTES = 25 * 1000 * 1000;

const path = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}/dictation`;

/** The answer, read field by field: an API from before dictation (or a 404) has no server engine. */
export function readDictationInfo(value: unknown): DictationInfo {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const positive = (n: unknown, fallback: number) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : fallback);
  return {
    engine: raw.engine === "server" ? "server" : null,
    maxSeconds: positive(raw.maxSeconds, DEFAULT_MAX_SECONDS),
    maxBytes: positive(raw.maxBytes, DEFAULT_MAX_BYTES),
  };
}

export const dictationQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspaces", workspaceId, "dictation"] as const,
    queryFn: async () => {
      try {
        return readDictationInfo(await api.request<unknown>("GET", path(workspaceId)));
      } catch {
        // No server dictation now (an older API, or one that can't be reached): the browser may still dictate.
        return readDictationInfo(null);
      }
    },
    staleTime: 5 * 60_000,
  });

/** Sends a recording to be transcribed. Multipart, which the JSON client doesn't send: the same cookie and errors. */
export async function transcribe(
  workspaceId: string,
  audio: Blob,
  options: { language: string; seconds: number; signal?: AbortSignal },
): Promise<Transcript> {
  const form = new FormData();
  form.set("audio", audio, dictationFileName(audio.type));
  form.set("language", options.language || "auto");
  if (Number.isFinite(options.seconds) && options.seconds > 0) form.set("seconds", String(Math.round(options.seconds * 10) / 10));
  let response: Response;
  try {
    response = await fetch(`${env.apiUrl.replace(/\/+$/, "")}${path(workspaceId)}`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json" },
      body: form,
      signal: options.signal,
    });
  } catch (cause) {
    if (options.signal?.aborted) throw cause;
    throw networkError("api", cause);
  }
  if (!response.ok) throw await errorFromResponse("api", response);
  const body = (await response.json()) as { text?: unknown; seconds?: unknown };
  return { text: typeof body.text === "string" ? body.text : "", seconds: typeof body.seconds === "number" ? body.seconds : options.seconds };
}
