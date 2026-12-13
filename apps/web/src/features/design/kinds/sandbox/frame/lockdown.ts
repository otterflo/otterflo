/*
 * The worker's second wall. The frame's Content-Security-Policy is the first: `connect-src 'none'`
 * and no script or worker source but the frame's own, which a blob: worker inherits. This removes
 * the APIs that reach the network, storage or another realm from the worker's global scope before
 * any runtime code runs, so even a browser that let a policy slip would leave design code nothing
 * to call. `import()` is syntax and can't be removed: only the policy stops it.
 */
export const REMOVED_GLOBALS = [
  // The network
  "fetch",
  "XMLHttpRequest",
  "XMLHttpRequestUpload",
  "WebSocket",
  "WebSocketStream",
  "EventSource",
  "WebTransport",
  "importScripts",
  "caches",
  "CacheStorage",
  "Cache",
  "FontFace",
  "fonts",
  "FontFaceSet",
  "RTCPeerConnection",
  "webkitRTCPeerConnection",
  "RTCDataChannel",
  "RTCRtpScriptTransform",
  // More realms: a nested worker would start with every API back
  "Worker",
  "SharedWorker",
  "ServiceWorker",
  "ServiceWorkerContainer",
  // Storage and channels (an opaque origin refuses them anyway)
  "indexedDB",
  "IDBFactory",
  "BroadcastChannel",
  "Notification",
  "storage",
  "StorageManager",
  "cookieStore",
  "CookieStore",
] as const;

/** Removes `REMOVED_GLOBALS` from the scope and every prototype in its chain. */
export function lockDown(scope: object): void {
  for (const name of REMOVED_GLOBALS) {
    for (let target: object | null = scope; target; target = Object.getPrototypeOf(target)) {
      if (Object.prototype.hasOwnProperty.call(target, name)) {
        try {
          delete (target as Record<string, unknown>)[name];
        } catch {
          // Not configurable: shadowed below.
        }
      }
    }
    if ((scope as Record<string, unknown>)[name] !== undefined) {
      Object.defineProperty(scope, name, { value: undefined, writable: false, configurable: false, enumerable: false });
    }
  }
  // navigator.serviceWorker and navigator.storage, where a worker has them.
  const navigatorObject = (scope as { navigator?: object }).navigator;
  if (navigatorObject) {
    for (const name of ["serviceWorker", "storage", "locks"]) {
      for (let target: object | null = navigatorObject; target; target = Object.getPrototypeOf(target)) {
        if (Object.prototype.hasOwnProperty.call(target, name)) {
          try {
            delete (target as Record<string, unknown>)[name];
          } catch {
            // Left as is: an opaque origin refuses them.
          }
        }
      }
    }
  }
}
