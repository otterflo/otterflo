import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { desktopAppOffer } from "@/features/desktop/mac-app";
import type { CatalogEntry } from "@/features/plugins/types";
import type { SetupListViewProps } from "../setup-list";
import type { SetupItem } from "../setup-rows";

/** "Finish setting up" on Home: what each row shows and where it leads. Which rows there are is in setup-rows.test.ts. */

interface StubProps {
  to: string;
  params?: Record<string, string>;
  children?: ReactNode;
  className?: string;
  "aria-label"?: string;
}
const LinkStub = ({ to, params = {}, children, className, "aria-label": label }: StubProps) =>
  createElement("a", { href: Object.entries(params).reduce((path, [name, value]) => path.replace(`$${name}`, value), to), className, "aria-label": label }, children);
vi.mock("@tanstack/react-router", async (original) => ({ ...(await original<typeof import("@tanstack/react-router")>()), Link: LinkStub }));

const { SetupListView } = await import("../setup-list");

const app = (provider: string, name: string): CatalogEntry => ({ kind: "account", provider, name, group: "more", via: "cloud", available: true, reason: null, authMethods: ["oauth"], connected: 0 });
const ITEMS: SetupItem[] = [
  { key: "tools", title: "Connect the tools you use", done: false, apps: [app("slack", "Slack"), app("gmail", "Gmail")] },
  {
    key: "people",
    title: "Invite your team",
    done: true,
    people: [
      { name: "Alex Morgan", image: null },
      { name: "sam@acme.example", image: null },
    ],
  },
  { key: "files", title: "Bring in your files", done: false },
];

const nothing = () => undefined;
const draw = (more: Partial<SetupListViewProps> = {}) => renderToStaticMarkup(createElement(SetupListView, { items: ITEMS, offer: null, onInvite: nothing, onFiles: nothing, onWrite: nothing, ...more }));
const rowsOf = (html: string) => html.split('data-slot="setup-row"').slice(1);
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map(([, href]) => href);
const wordsOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, "\n")
    .split("\n")
    .map((part) => part.trim())
    .filter(Boolean);

describe("Finish setting up", () => {
  it("says of each thing whether it is done", () => {
    const rows = rowsOf(draw()).map((row) => wordsOf(`<div ${row}`));
    expect(rows.map(([mark, title]) => [mark, title])).toEqual([
      ["To do", "Connect the tools you use"],
      ["Done", "Invite your team"],
      ["To do", "Bring in your files"],
    ]);
  });

  it("leads from the tools to Plugins, and from a logo to that app", () => {
    const [tools] = rowsOf(draw());
    expect(hrefs(tools!)).toEqual([expect.stringMatching(/\/plugins$/), expect.stringMatching(/\/plugins\/.*slack$/), expect.stringMatching(/\/plugins\/.*gmail$/)]);
    expect(tools).toContain('aria-label="Slack"');
  });

  it("has the way back into a setup that was left", () => {
    expect(hrefs(draw({ items: [{ key: "folders", title: "Choose your team folders and people", done: false }] }))).toEqual(["/onboarding"]);
  });

  it("keeps its rows' places while they aren't known", () => {
    const html = draw({ items: undefined });
    expect(html).toContain('aria-busy="true"');
    expect(html.split("h-[46px]")).toHaveLength(4);
    expect(wordsOf(html)).toEqual(["Finish setting up"]);
  });

  it("can be put away only where it says so", () => {
    expect(draw()).not.toContain("Hide");
    expect(draw({ onHide: nothing })).toContain(">Hide</button>");
  });

  it("offers the desktop app at its foot, in a browser only", () => {
    expect(draw()).not.toContain("Get the Mac app");
    expect(draw({ offer: desktopAppOffer({}, false, "macos", null) })).toContain("Get the Mac app");
    expect(desktopAppOffer({}, true, "macos", null)).toBeNull();
  });
});
