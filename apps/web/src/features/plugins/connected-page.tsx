import { useEffect, useState } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { cn } from "@otterflo/ui/lib/utils";
import { announceReturn } from "./hand-off";

/**
 * `/plugins/connected` (global): the tab a provider's sign-in comes back to (W121b's "Tab
 * closes"; contracts/plugins.md, "Through the connect service", step 4). It tells the tab that started the
 * connect, which takes it from there, and closes itself. A browser that keeps it open shows one
 * line and the way back.
 */
export function PluginConnectedPage() {
  const [stayed, setStayed] = useState(false);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const flow = query.get("flow");
    const status = query.get("status") ?? "";
    if (flow) announceReturn(flow, status);
    window.close();
    // Still here a moment later: this tab wasn't opened by Otterflo, or the browser keeps it.
    const timer = window.setTimeout(() => setStayed(true), 400);
    return () => window.clearTimeout(timer);
  }, []);
  if (!stayed) return null;
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background px-6 text-center">
      <p className="text-sm text-muted-foreground">You can close this tab. Otterflo has it from here.</p>
      <a href="/" className={cn(buttonVariants({ variant: "outline" }))}>
        Back to Otterflo
      </a>
    </main>
  );
}
