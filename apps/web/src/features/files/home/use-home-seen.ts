import { useCallback, useEffect, useRef } from "react";
import { markHomeSeen } from "./api";
import { startSeenTimer } from "./seen";

/** Says the person saw Home (./seen.ts): after 5 seconds on screen, then every 5 minutes, and when they open something. */
export function useHomeSeen(workspaceId: string): () => void {
  const timer = useRef<ReturnType<typeof startSeenTimer> | null>(null);
  useEffect(() => {
    const ping = () => void markHomeSeen(workspaceId).catch(() => undefined);
    const seen = startSeenTimer(ping, { now: () => Date.now(), setTimeout: (callback, ms) => window.setTimeout(callback, ms), clearTimeout: (handle) => window.clearTimeout(handle as number) }, document.visibilityState === "visible");
    timer.current = seen;
    const onVisibility = () => seen.setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      seen.stop();
      timer.current = null;
    };
  }, [workspaceId]);
  return useCallback(() => timer.current?.interacted(), []);
}
