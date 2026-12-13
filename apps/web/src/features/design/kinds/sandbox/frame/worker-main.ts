import { lockDown } from "./lockdown";
import { startKindWorker } from "./worker-core";

/*
 * The worker inside the sandbox frame: bundled into one classic script and embedded in the frame's
 * document (vite-plugins/kind-sandbox.ts), started from a blob: URL so it inherits the frame's
 * policy. Design code runs here, off the frame's thread, so a model stuck in a loop never freezes
 * a page, and the app stops it by removing the frame.
 */

/** The worker's global scope (the app's TypeScript has the DOM's types, not a worker's). */
const scope = self as unknown as { onmessage: ((event: MessageEvent) => void) | null };
lockDown(scope);

scope.onmessage = (event: MessageEvent) => {
  scope.onmessage = null;
  const data = event.data as { source?: unknown; assets?: unknown } | null;
  const port = event.ports[0];
  if (!port || !data || typeof data.source !== "string" || typeof data.assets !== "object" || data.assets === null) return;
  startKindWorker({ source: data.source, assets: data.assets as Record<string, ArrayBuffer>, port });
};
