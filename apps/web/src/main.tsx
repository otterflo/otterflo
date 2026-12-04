// Self-hosted fonts (docs/design.md): Inter for the UI, Geist Mono for code. The word "Otterflo"
// is the outlined lockup (OtterLockup), not a font.
import "@fontsource-variable/inter";
import "@fontsource-variable/geist-mono";
import "./styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { configureShortcuts } from "@otterflo/ui/hooks/use-shortcut";
import { App } from "./app";
import { env } from "./env";
import { installDesktopAuth } from "./features/desktop/auth-fetch";
import { desktopBridge } from "./features/desktop/bridge";
import { startColorTheme } from "./lib/theme/color-theme";

// The color theme saved on this device, before the first paint (docs/design.md, "Themes").
startColorTheme();

// In development, say so when a button's shortcut has no ShortcutScope around it.
configureShortcuts({ warnUnscoped: import.meta.env.DEV });

// In the Otterflo app, the API is called with the active account's token (contracts/desktop.md).
const desktop = desktopBridge();
if (desktop) installDesktopAuth(desktop, env.apiUrl);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
