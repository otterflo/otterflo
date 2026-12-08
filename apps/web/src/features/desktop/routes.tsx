import { createRoute, lazyRouteComponent, redirect, type AnyRoute } from "@tanstack/react-router";
import { desktopBridge } from "./bridge";

/**
 * The desktop-only pages. They load only in the Otterflo app: in a browser, Settings › This computer
 * goes back to Settings, and the app's own pages to `/`.
 */
function requireDesktop(to: string) {
  return () => {
    if (!desktopBridge()) throw redirect({ to });
  };
}

/**
 * Settings › This computer: Overview (D16), Drives (D17), a workspace on this computer as a drive or a
 * workspace folder (D18a, D18b) and Claude Code (D13), under `/w/{ws}/settings`.
 */
export function desktopSettingsRoutes(settings: AnyRoute): AnyRoute[] {
  const page = (path: string, component: ReturnType<typeof lazyRouteComponent>) =>
    createRoute({
      getParentRoute: () => settings,
      path,
      beforeLoad: ({ params }) => {
        if (!desktopBridge()) {
          throw redirect({ to: "/w/$workspace/settings/account", params: { workspace: (params as { workspace: string }).workspace } });
        }
      },
      component,
    });
  return [
    page("this-mac", lazyRouteComponent(() => import("./this-mac-page"), "ThisMacPage")),
    page("this-mac/drives", lazyRouteComponent(() => import("./drives-page"), "DrivesPage")),
    page("this-mac/drives/$drive", lazyRouteComponent(() => import("./folder-page"), "FolderPage")),
    page("this-mac/claude-code", lazyRouteComponent(() => import("./claude-code-page"), "ClaudeCodePage")),
  ];
}

/** The app's own pages outside a workspace: first run (D10) and the menu bar extra (D12). */
export function desktopRoutes(root: AnyRoute): AnyRoute[] {
  return [
    createRoute({
      getParentRoute: () => root,
      path: "/desktop/setup",
      beforeLoad: requireDesktop("/"),
      component: lazyRouteComponent(() => import("./setup-page"), "SetupPage"),
    }),
    createRoute({
      getParentRoute: () => root,
      path: "/desktop/menu-bar",
      beforeLoad: requireDesktop("/"),
      component: lazyRouteComponent(() => import("./menu-bar-page"), "MenuBarPage"),
    }),
  ];
}
