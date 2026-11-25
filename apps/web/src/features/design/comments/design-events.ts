/*
 * A design's activity stream (contracts/design.md, "Agent activity"):
 * `GET /v1/workspaces/:id/designs/:nodeId/activity`, a `text/event-stream` of activity, comment
 * and change events. One connection per open design, shared by everyone who subscribes: the
 * comments panel listens for `design.comment`, and the canvas can listen on the same connection.
 * It reconnects with a backoff, and after 45 s of silence (the API sends a heartbeat every 15 s).
 */
import { env } from "@/env";
import { SseParser } from "@/features/chats/sse";

export type DesignEvent = { type: string; [key: string]: unknown };
export type DesignEventListener = (event: DesignEvent) => void;

interface Connection {
  listeners: Set<DesignEventListener>;
  stop: () => void;
}

const connections = new Map<string, Connection>();

export function designActivityUrl(apiUrl: string, workspaceId: string, nodeId: string): string {
  return `${apiUrl.replace(/\/+$/, "")}/v1/workspaces/${encodeURIComponent(workspaceId)}/designs/${encodeURIComponent(nodeId)}/activity`;
}

/** A parsed event, or null for anything that isn't an object with a `type`. */
export function parseDesignEvent(data: string): DesignEvent | null {
  try {
    const value = JSON.parse(data) as unknown;
    return value && typeof value === "object" && typeof (value as { type?: unknown }).type === "string" ? (value as DesignEvent) : null;
  } catch {
    return null;
  }
}

function connect(url: string, emit: (event: DesignEvent) => void): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;

  const resetIdle = () => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => controller?.abort(), 45_000);
  };

  const schedule = () => {
    if (stopped) return;
    const delay = Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5)) * (0.8 + Math.random() * 0.4);
    attempt++;
    retry = setTimeout(() => void open(), delay);
  };

  async function open() {
    if (stopped) return;
    controller = new AbortController();
    const parser = new SseParser();
    try {
      const response = await fetch(url, { credentials: "include", headers: { Accept: "text/event-stream" }, signal: controller.signal });
      // Gone, or not for this person: no point in asking again.
      if (response.status === 401 || response.status === 403 || response.status === 404) return;
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      attempt = 0;
      resetIdle();
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        resetIdle();
        for (const message of parser.push(value)) {
          const event = parseDesignEvent(message.data);
          if (event) emit(event);
        }
      }
    } catch {
      // A drop, a silent link or a server error: try again below.
    } finally {
      if (idle) clearTimeout(idle);
    }
    schedule();
  }

  void open();
  return () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    if (idle) clearTimeout(idle);
    controller?.abort();
  };
}

/** Listens to a design's events; the connection opens with the first listener and closes with the last. */
export function subscribeDesignEvents(workspaceId: string, nodeId: string, listener: DesignEventListener): () => void {
  const key = `${workspaceId}:${nodeId}`;
  let connection = connections.get(key);
  if (!connection) {
    const listeners = new Set<DesignEventListener>();
    const stop = connect(designActivityUrl(env.apiUrl, workspaceId, nodeId), (event) => {
      for (const each of [...listeners]) each(event);
    });
    connection = { listeners, stop };
    connections.set(key, connection);
  }
  connection.listeners.add(listener);
  return () => {
    const current = connections.get(key);
    if (!current) return;
    current.listeners.delete(listener);
    if (current.listeners.size === 0) {
      current.stop();
      connections.delete(key);
    }
  };
}
