import { describe, expect, it } from "vitest";
import { workspaceShortcutIndex } from "../account-menu";
import { helpActions, helpLinks, versionLabel } from "../help-menu";

const key = (code: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
  code,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("switching workspaces from the keyboard", () => {
  it("takes ⌃1–⌃9 on a Mac, in the menu's order", () => {
    expect(workspaceShortcutIndex(key("Digit1", { ctrlKey: true }), "mac")).toBe(0);
    expect(workspaceShortcutIndex(key("Digit9", { ctrlKey: true }), "mac")).toBe(8);
  });

  it("leaves other keys alone, and Ctrl and a digit elsewhere, which switch the browser's tabs", () => {
    expect(workspaceShortcutIndex(key("Digit0", { ctrlKey: true }), "mac")).toBeNull();
    expect(workspaceShortcutIndex(key("Digit1", { metaKey: true }), "mac")).toBeNull();
    expect(workspaceShortcutIndex(key("Digit1", { ctrlKey: true, shiftKey: true }), "mac")).toBeNull();
    expect(workspaceShortcutIndex(key("Digit1"), "mac")).toBeNull();
    expect(workspaceShortcutIndex(key("Digit1", { ctrlKey: true }), "other")).toBeNull();
  });
});

describe("the help menu", () => {
  it("links to the open-source repository and its user guide unless a build sets its own pages; support only when set", () => {
    const links = helpLinks({});
    expect(links.docs).toBe("https://github.com/otterflo/otterflo/blob/main/docs/guide/README.md");
    expect(links.repository).toBe("https://github.com/otterflo/otterflo");
    expect(links.bug).toBe("https://github.com/otterflo/otterflo/issues/new");
    expect(links.support).toBeNull();
    expect(helpLinks({ VITE_HELP_DOCS_URL: "https://docs.acme.example", VITE_HELP_SUPPORT_URL: " mailto:help@acme.example " })).toMatchObject({
      docs: "https://docs.acme.example",
      support: "mailto:help@acme.example",
    });
  });

  it("names the version, or says it's a development build", () => {
    expect(versionLabel("0.14.2", false)).toBe("Otterflo 0.14.2");
    expect(versionLabel("0.14.2", true)).toBe("Development build");
    expect(versionLabel("0.0.0", false)).toBe("Development build");
    expect(versionLabel(undefined, false)).toBe("Development build");
  });

  it("opens the private form for feedback, bugs and support on hosted Otterflo, and keeps the links elsewhere", () => {
    expect(helpActions(helpLinks({}), true)).toEqual({ feedback: { kind: "form" }, bug: { kind: "form" }, support: { kind: "form" } });
    expect(helpActions(helpLinks({}), false)).toEqual({
      feedback: { kind: "link", href: "https://github.com/otterflo/otterflo/discussions" },
      bug: { kind: "link", href: "https://github.com/otterflo/otterflo/issues/new" },
      support: null,
    });
    expect(helpActions(helpLinks({ VITE_HELP_SUPPORT_URL: "mailto:help@acme.example" }), false).support).toEqual({ kind: "link", href: "mailto:help@acme.example" });
  });
});
