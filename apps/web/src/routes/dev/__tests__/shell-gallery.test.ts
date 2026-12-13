import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShellGallery } from "../shell-gallery";

// Capture targets without a workspace route or a live router.
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ children, to, hash, disabled }: { children: ReactNode; to: string; hash?: string; disabled?: boolean }) =>
    createElement("a", { href: disabled ? undefined : to + (hash ? `#${hash}` : "") }, children),
}));

function split(chrome: string, theme = "light") {
  vi.stubGlobal("location", { pathname: "/dev/shell", search: `?view=split&chrome=${chrome}&theme=${theme}` });
  return renderToStaticMarkup(createElement(ShellGallery));
}

afterEach(() => vi.unstubAllGlobals());

describe("the First Light split preview", () => {
  it("pairs the Home tree and chat with the same document without signing in", () => {
    const html = split("desktop");
    expect([...html.matchAll(/data-section-id="([^"]+)"/g)].map((match) => match[1])).toEqual([
      "chats", "favorites", "teamspaces", "shared", "private",
    ]);
    expect(html).toContain("Team Folders");
    expect(html).toContain('data-kind="project"');
    expect(html).toContain('data-kind="csv"');
    expect(html).toContain('data-slot="first-light-team-icon"');
    expect(html).toContain('data-slot="chat-thread"');
    expect(html).toContain('data-slot="agent-reply"');
    expect(html).toContain('data-slot="agent-review"');
    expect(html).toContain('aria-label="Reply"');
    expect(html).toContain("<h1>Holiday drop brief</h1>");
    expect(html).not.toContain("Search files, chats and people");
  });

  it("keeps preview links out of the signed-in workspace", () => {
    const html = split("desktop");
    expect(html).toContain('href="/dev/shell"');
    for (const page of ["chat", "tasks", "design", "plugins"]) expect(html).toContain(`href="/dev/first-light#${page}"`);
    expect(html).not.toContain('href="/w/');
  });

  it.each(["browser", "mac", "desktop"])("places one panel control in the correct header for %s", (chrome) => {
    const html = split(chrome, "dark");
    const header = html.indexOf('data-slot="sidebar-header"');
    expect(header).toBeGreaterThan(0);
    expect(html).toContain('data-shot="shell" class="dark');
    expect(html.match(/aria-label="Hide side panel"/g)).toHaveLength(1);
    // Before the title in the panel's header everywhere, a browser included (the founder, 2026-12-13).
    expect(html.indexOf('aria-label="Hide side panel"')).toBeGreaterThan(header);
    expect(html.includes("bg-[#ff5f57]")).toBe(chrome === "mac");
    expect(html.includes('data-tauri-drag-region="deep"')).toBe(chrome !== "browser");
  });
});
