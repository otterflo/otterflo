// One font (docs/design.md, "Type"): Inter, self-hosted, with its optical sizes, so a large title is
// cut closer than small text. Code uses the system's own monospace, so no second font ships. The
// word "Otterflo" is drawn with the logo (OtterLockup), not typed.
import "@fontsource-variable/inter/opsz.css";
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
import { removeRetiredKeys } from "./lib/local-storage";
import { markPlatform } from "./lib/platform";
import { holdStrayDrops } from "./lib/stray-drops";

// The tab's recent errors, kept here for a bug report the person may choose to attach them to (features/feedback).
captureErrors(window, console);

// Error tracking, only when the server has it on (features/error-tracking): off, the reporter never loads and nothing is sent.
void errorTracking.start({ target: window, settings: () => errorReportSettings(), load: () => import("./features/error-tracking/reporter") });

// What this device still keeps from features that are gone.
removeRetiredKeys();

// In development, say so when a button's shortcut has no ShortcutScope around it.
configureShortcuts({ warnUnscoped: import.meta.env.DEV });

// In the Otterflo app, the API is called with the active account's token (contracts/desktop.md).
const desktop = desktopBridge();
if (desktop) installDesktopAuth(desktop, env.apiUrl);

// A file let go beside what takes it doesn't open in the app's place.
holdStrayDrops(window);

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
