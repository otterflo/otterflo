// Self-hosted fonts (docs/design.md): Inter for the UI, Bricolage Grotesque 800 for the
// wordmark, Geist Mono for code.
import "@fontsource-variable/inter";
import "@fontsource/bricolage-grotesque/800.css";
import "@fontsource-variable/geist-mono";
import "./styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { configureShortcuts } from "@otterflo/ui/hooks/use-shortcut";
import { App } from "./app";

// In development, say so when a button's shortcut has no ShortcutScope around it.
configureShortcuts({ warnUnscoped: import.meta.env.DEV });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
