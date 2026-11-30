// Debug builds only (src/bridge.rs): the page's errors and failed loads, in the app's log.
(() => {
  const send = (message) => {
    try {
      window.__TAURI_INTERNALS__?.invoke("bridge", { method: "debug.log", args: [String(message)] });
    } catch {}
  };
  window.addEventListener("error", (event) => send(`${event.message} at ${event.filename}:${event.lineno}`), true);
  window.addEventListener("unhandledrejection", (event) => send(`unhandled: ${event.reason?.stack || event.reason}`));
  const original = console.error.bind(console);
  console.error = (...parts) => {
    send(parts.map((part) => (part instanceof Error ? part.stack : String(part))).join(" "));
    original(...parts);
  };
  document.addEventListener("DOMContentLoaded", () => send(`loaded ${location.href} root=${document.getElementById("root") ? "yes" : "no"}`));
})();
