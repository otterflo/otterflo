import { FATAL, HELLO, isInitMessage, type FatalMessage } from "../protocol";

/*
 * The sandbox frame's only script, inlined in kind-sandbox.html and pinned by its hash in the
 * page's policy (vite-plugins/kind-sandbox.ts). It runs no design code itself: it starts the worker
 * (worker-main.ts, embedded below as text) and hands it the app's port.
 *
 * The page is served from the app's own origin, so it must refuse to work anywhere but inside the
 * app's sandboxed iframe. Framed without `sandbox` it would run with the app's origin, and anyone
 * could send it code. Two checks, neither of which the embedding page can fake:
 *   - its origin is opaque (`self.origin` is "null"): the iframe has no allow-same-origin, or the
 *     header policy's `sandbox` applied;
 *   - `init` comes from its parent window, from the origin of this page's own URL: only the app.
 */

declare const __KIND_SANDBOX_WORKER__: string;

(() => {
  if (self.origin !== "null" || window.parent === window) return;
  const appOrigin = location.origin;
  const parentWindow = window.parent;
  let started = false;

  const fatal = (message: string) => {
    const data: FatalMessage = { type: FATAL, message };
    parentWindow.postMessage(data, appOrigin);
  };

  window.addEventListener("message", (event: MessageEvent) => {
    if (started || event.source !== parentWindow || event.origin !== appOrigin) return;
    const port = event.ports[0];
    if (!port || !isInitMessage(event.data)) return;
    started = true;
    const { kind, source, assets } = event.data;
    let worker: Worker;
    try {
      const url = URL.createObjectURL(new Blob([__KIND_SANDBOX_WORKER__], { type: "text/javascript" }));
      worker = new Worker(url, { name: `${kind} design` });
    } catch (error) {
      fatal(`The sandbox couldn't start its worker: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    worker.addEventListener("error", (event: ErrorEvent) => {
      event.preventDefault();
      fatal(event.message || "The sandbox's worker stopped.");
    });
    // The frame needs neither the assets nor the port: both move on to the worker.
    worker.postMessage({ source, assets }, [port, ...new Set(Object.values(assets))]);
  });

  parentWindow.postMessage({ type: HELLO }, appOrigin);
})();
