// One font (docs/design.md, "Type"): Inter, self-hosted. Code uses the system's own monospace, so
// no second font ships. The word "Otterflo" is the outlined lockup (OtterLockup), not a font.
import "@fontsource-variable/inter";
import "./styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { configureShortcuts } from "@otterflo/ui/hooks/use-shortcut";
import { App } from "./app";
import { env } from "./env";
import { installDesktopAuth } from "./features/desktop/auth-fetch";
import { desktopBridge } from "./features/desktop/bridge";
import { errorReportSettings, errorTracking } from "./features/error-tracking/start";
import { captureErrors } from "./features/feedback/console-note";
import { startColorTheme } from "./lib/theme/color-theme";
import { markPlatform } from "./lib/platform";

// The tab's recent errors, kept here for a bug report the person may choose to attach them to (features/feedback).
captureErrors(window, console);

// Error tracking, only when the server has it on (features/error-tracking): off, the reporter never loads and nothing is sent.
void errorTracking.start({ target: window, settings: () => errorReportSettings(), load: () => import("./features/error-tracking/reporter") });

// The color theme saved on this device, before the first paint (docs/design.md, "Themes").
startColorTheme();

// In development, say so when a button's shortcut has no ShortcutScope around it.
configureShortcuts({ warnUnscoped: import.meta.env.DEV });

// In the Otterflo app, the API is called with the active account's token (contracts/desktop.md).
const desktop = desktopBridge();
if (desktop) installDesktopAuth(desktop, env.apiUrl);

// Code's size follows the system, as VS Code's does (lib/platform.ts).
markPlatform();

createRoot(document.getElementById("root")!, {
  // An error a screen's error boundary caught: logged as React logs it, and reported when error tracking is on.
  onCaughtError: (error, info) => {
    console.error(error, info.componentStack ?? "");
    errorTracking.caught(error);
  },
}).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
