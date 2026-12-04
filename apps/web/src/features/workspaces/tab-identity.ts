import { useEffect } from "react";

/*
 * The browser tab: "Acme Software · Otterflo", always with Otterflo's own icon, so the app's
 * window is easy to find among a person's tabs (the founder, 2026-12-03; it used to show the
 * workspace's square, W91a). The title still tells workspaces apart. Pages outside a workspace
 * put the app's title back.
 */

const APP_TITLE = "Otterflo";
const APP_ICON = "/favicon.svg";

/** "Acme Software · Otterflo". */
export function tabTitle(name: string | null): string {
  return name ? `${name} · ${APP_TITLE}` : APP_TITLE;
}

function setIcon(href: string): void {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  link.type = "image/svg+xml";
  if (link.getAttribute("href") !== href) link.href = href;
}

/** The tab's title for a workspace's pages, with the app's icon; the app's title again when they go. */
export function useWorkspaceTab(workspace: { name: string }): void {
  const { name } = workspace;
  useEffect(() => {
    document.title = tabTitle(name);
    setIcon(APP_ICON);
    return () => {
      document.title = APP_TITLE;
    };
  }, [name]);
}

/** A page outside any workspace: its own title, the app's icon. */
export function usePageTitle(title: string): void {
  useEffect(() => {
    document.title = title;
    setIcon(APP_ICON);
    return () => {
      document.title = APP_TITLE;
    };
  }, [title]);
}
