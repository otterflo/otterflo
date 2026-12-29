import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { RunningRow } from "@/features/runs/running";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { answer, APP, APP_SLUG, change, CHAT, drawAt, repo, run, SITE, type Known } from "./code-app";

/* Code's side panel, as somebody sees it at an address: which rows are there, what they say at their end, and which is marked. */

const running = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("@/features/runs/use-running", async (original) => ({ ...(await original<typeof import("@/features/runs/use-running")>()), useRunning: () => ({ ...running, entries: [], loaded: true }) }));

// The frame of every side panel has tests of its own: here, what Code puts in it.
vi.mock("@/features/side-panel/activity-side-panel", async (original) => ({
  ...(await original<typeof import("@/features/side-panel/activity-side-panel")>()),
  ActivitySidePanel: ({ pinned, sections }: { pinned: ReactNode; sections: readonly SidePanelSection[] }) => createElement("nav", null, pinned, ...sections.map((section) => createElement(Section, { key: section.id, section }))),
}));
function Section({ section: { Body, useVisible = () => true } }: { section: SidePanelSection }) {
  return useVisible() ? createElement(Body) : null;
}

const { CodeSidePanel } = await import("../code-panel");

const FASTER = change(214, "The customer list opens faster", { ready: true });
const INVITES = change(215, "Invites always arrive", { chatId: CHAT });

async function panelAt(path: string, { runs = [], ...known }: Known & { runs?: RunningRow[] } = {}) {
  running.rows = runs;
  const dom = await drawAt(path, CodeSidePanel, { changes: { open: answer([INVITES, FASTER]) }, ...known });
  const rows = dom.querySelectorAll("[data-slot=row-control]");
  return {
    names: rows.map((row) => row.textContent),
    buttons: dom.querySelectorAll("button").map((button) => button.textContent),
    marked: rows.filter((row) => row.getAttribute("aria-current")).map((row) => [row.textContent, row.getAttribute("aria-current")]),
    href: (name: string) => rows.find((row) => row.textContent.startsWith(name))?.getAttribute("href") ?? null,
    text: dom.querySelectorAll("p").map((p) => p.textContent),
    dots: dom.querySelectorAll("[role=img]").map((each) => each.getAttribute("aria-label")),
  };
}

describe("Code's side panel", () => {
  it("has the lists with their numbers, then only the folders that hold a repository", async () => {
    const panel = await panelAt("/code/open");
    expect(panel.names).toEqual(["Open changes2", "Merged", "Repositories2", "Development2", "acme-app2", "Invites always arrive", "The customer list opens fasterReadyReady to merge", "acme-website"]);
    expect(panel.buttons).toContain("New change");
    expect(panel.marked).toEqual([["Open changes2", "page"]]);
  });

  it("marks the change that is open, and its list with it", async () => {
    const panel = await panelAt(`/repos/${APP_SLUG}/pulls/215`);
    expect(panel.marked).toEqual([
      ["Open changes2", "true"],
      ["Invites always arrive", "page"],
    ]);
    expect((await panelAt(`/repos/${APP_SLUG}`)).marked).toEqual([["acme-app2", "page"]]);
  });

  it("carries a change's own chat along in its link, and leads a repository's name to its page", async () => {
    const panel = await panelAt("/code/open");
    expect(panel.href("Invites")).toBe(`/w/acme/repos/${APP_SLUG}/pulls/215?chat=${CHAT}`);
    expect(panel.href("acme-app")).toBe(`/w/acme/repos/${APP_SLUG}`);
  });

  it("puts a new chat in place of the one of the change they leave, for a change without one", async () => {
    const at = `/repos/${APP_SLUG}/pulls/215`;
    expect((await panelAt(`${at}?chat=${CHAT}`)).href("The customer")).toBe(`/w/acme/repos/${APP_SLUG}/pulls/214?chat=new`);
    // Another chat beside it isn't that change's: the link says nothing about it, so it stays.
    expect((await panelAt(`${at}?chat=${SITE}`)).href("The customer")).toBe(`/w/acme/repos/${APP_SLUG}/pulls/214`);
  });

  it("says who waits: amber for the reader, nothing for somebody else's question, dots only while an agent works", async () => {
    const asks = await panelAt("/code/open", { runs: [run({ status: "waiting_approval", waiting: { kind: "approval", label: "Push" } } as Partial<RunningRow>)] });
    expect(asks.names).toContain("Invites always arriveWaiting for you");
    expect(asks.dots).toEqual([]);
    const other = await panelAt("/code/open", { runs: [run({ status: "waiting_approval" })] });
    expect(other.names).toContain("Invites always arrive");
    expect(other.dots).toEqual([]);
    expect((await panelAt("/code/open", { runs: [run()] })).dots).toEqual(["Otterflo is working on this"]);
  });

  it("shows five of a repository's changes and leads to the rest", async () => {
    const many = { changes: { open: answer(Array.from({ length: 8 }, (_, i) => change(300 + i, `Change ${i}`))) } };
    const panel = await panelAt("/code/open", many);
    expect(panel.names.filter((name) => name.startsWith("Change"))).toHaveLength(5);
    expect(panel.href("See all")).toBe(`/w/acme/code/open?repo=${APP}`);
    // The one on the page is in the panel too, however old it is.
    expect((await panelAt(`/repos/${APP_SLUG}/pulls/307`, many)).names).toContain("Change 7");
  });

  it("says why GitHub couldn't be asked, and keeps what is known", async () => {
    const panel = await panelAt("/code/open", {
      repos: [repo(APP, "acme-app"), repo(SITE, "acme-website", { status: "disconnected", statusReason: "removed_from_app" })],
      changes: { open: answer([FASTER], { unread: [{ mountId: APP, reason: "unreachable" }], counts: { open: 1, openCapped: false, merged: 0, byMount: { [APP]: 1, [SITE]: null } } }) },
    });
    expect(panel.names).toContain("acme-websiteNot connected");
    expect(panel.names).toContain("The customer list opens fasterReadyReady to merge");
    expect(panel.text).toEqual(["GitHub didn't answer, so newer changes may be missing. "]);
  });

  it("has no New change and no folders while there is no repository", async () => {
    const panel = await panelAt("/code", { repos: [], status: { configured: true, installation: null }, changes: { open: answer([], { counts: { open: 0, openCapped: false, merged: 0, byMount: {} } }) } });
    expect(panel.names).toEqual(["Open changes", "Merged", "Repositories"]);
    expect(panel.buttons).toEqual([]);
  });
});
