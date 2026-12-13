import { FATAL, FRAME_FILE, HELLO, type InitMessage } from "./protocol";
import type { SandboxFrame, SandboxFrameEvents } from "./runner";

/** The frame's address on the app's own origin (served by vite-plugins/kind-sandbox.ts). */
export function sandboxFrameUrl(): string {
  return `${import.meta.env.BASE_URL}${FRAME_FILE}`;
}

/**
 * A hidden, sandboxed iframe on the sandbox's document. `allow-scripts` only: no
 * allow-same-origin (an opaque origin, so no cookies, storage or access to this page), no popups,
 * forms, modals or navigation of this page. Its messages count only when they come from its own
 * window.
 */
export function openSandboxFrame(events: SandboxFrameEvents, url = sandboxFrameUrl()): SandboxFrame {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.setAttribute("aria-hidden", "true");
  iframe.setAttribute("data-otterflo-sandbox", "");
  iframe.tabIndex = -1;
  iframe.title = "Design sandbox";
  iframe.style.cssText = "position:fixed;left:-10px;top:-10px;width:1px;height:1px;border:0;opacity:0;pointer-events:none;";

  const onMessage = (event: MessageEvent) => {
    if (event.source !== iframe.contentWindow || event.source === null) return;
    const data = event.data as { type?: unknown; message?: unknown } | null;
    if (!data || typeof data !== "object") return;
    if (data.type === HELLO) events.hello();
    else if (data.type === FATAL) events.fatal(typeof data.message === "string" ? data.message.slice(0, 500) : "unknown error");
  };
  window.addEventListener("message", onMessage);
  iframe.src = url;
  document.body.append(iframe);

  return {
    post(message: InitMessage, transfer: Transferable[]) {
      // An opaque origin can't be named as a target: "*" goes to this iframe's window, whatever it shows.
      iframe.contentWindow?.postMessage(message, "*", transfer);
    },
    destroy() {
      window.removeEventListener("message", onMessage);
      iframe.remove();
    },
  };
}
