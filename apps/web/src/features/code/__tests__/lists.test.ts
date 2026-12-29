import { describe, expect, it, vi } from "vitest";
import type { RunningRow } from "@/features/runs/running";
import { answer, APP, APP_SLUG, change, CHAT, drawAt, repo, REPOS, run, SITE, type Known } from "./code-app";

/* Code's lists as somebody reads them: every open change, what was merged, the repositories, and the page while there is no code. */

const running = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("@/features/runs/use-running", async (original) => ({ ...(await original<typeof import("@/features/runs/use-running")>()), useRunning: () => ({ ...running, entries: [], loaded: true }) }));

const { MergedChanges, OpenChanges } = await import("../changes-list");
const { RepositoriesPage } = await import("../repositories-list");
const { CodeHome } = await import("../code-home");

async function listAt(path: string, { runs = [], ...known }: Known & { runs?: RunningRow[] } = {}) {
  running.rows = runs;
  const page = path.startsWith("/code/open") ? OpenChanges : path.startsWith("/code/merged") ? MergedChanges : path.startsWith("/code/repositories") ? RepositoriesPage : CodeHome;
  const dom = await drawAt(path, page, known);
  const rows = dom.querySelectorAll("ul").filter((list) => list.getAttribute("aria-label")).flatMap((list) => list.querySelectorAll("li"));
  return {
    text: dom.textContent,
    rows: rows.map((row) => row.textContent),
    links: rows.map((row) => row.querySelector("a")?.getAttribute("href") ?? null),
    buttons: dom.querySelectorAll("button").map((button) => button.getAttribute("aria-label") ?? button.textContent),
    link: (name: string) => dom.querySelectorAll("a").find((a) => a.textContent.includes(name))?.getAttribute("href") ?? null,
    title: dom.querySelector("h1")?.textContent,
  };
}

const FASTER = change(214, "The customer list opens faster", { ready: true, chatId: CHAT, changes: { files: 3, added: 64, removed: 21 } });

describe("the list of open changes", () => {
  it("says of each what it is, where, who made it, and what waits", async () => {
    const sams = change(218, "Fewer steps to invite", { by: { agent: null, person: { userId: "u-sam", name: "Sam Taylor" } } });
    const { rows, links, title } = await listAt("/code/open", { changes: { open: answer([FASTER, sams]) } });
    expect(title).toBe("Open changes");
    expect(rows[0]).toContain("The customer list opens faster");
    expect(rows[0]).toContain("acme-app");
    expect(rows[0]).toContain("Otterflo, for you");
    expect(rows[0]).toContain("Ready");
    expect(rows[0]).toContain("+64");
    expect(rows[1]).toContain("Sam Taylor");
    // Nobody knows how large it is, so nothing is said about it.
    expect(rows[1]).not.toContain("+");
    expect(links[0]).toBe(`/w/acme/repos/${APP_SLUG}/pulls/214?chat=${CHAT}`);
  });

  it("is never called ready while an agent works on it or asks about it", async () => {
    expect((await listAt("/code/open", { changes: { open: answer([FASTER]) }, runs: [run()] })).rows[0]).not.toContain("Ready");
    const asks = await listAt("/code/open", { changes: { open: answer([FASTER]) }, runs: [run({ status: "waiting_approval", waiting: { kind: "approval", label: "Push" } } as Partial<RunningRow>)] });
    expect(asks.rows[0]).toContain("Waiting for you");
    expect(asks.rows[0]).not.toContain("Ready");
  });

  it("leads nowhere from the branch of a conversation the reader can't open, and names nothing of it", async () => {
    const hidden = change(null, "Changes in acme-app", { id: "2c1f5a52-5b0b-4d0c-9a51-aaaaaaaaaaaa" });
    const { links } = await listAt("/code/open", { changes: { open: answer([hidden]) } });
    expect(links).toEqual([null]);
  });

  it("has 25 rows at first, and those of one repository when the address says so", async () => {
    const many = answer(Array.from({ length: 40 }, (_, i) => change(300 + i, `Change ${i}`)));
    const all = await listAt("/code/open", { changes: { open: many } });
    expect(all.rows).toHaveLength(25);
    expect(all.buttons).toContain("Show more");
    const one = await listAt(`/code/open?repo=${APP}`, { changes: { open: many }, ofApp: answer([FASTER]) });
    expect(one.rows).toHaveLength(1);
    // One that was taken out of Files since hides nothing.
    expect((await listAt("/code/open?repo=gone", { changes: { open: many } })).rows).toHaveLength(25);
  });

  it("says why newer changes may be missing, with a way to put it right for whoever may", async () => {
    const known: Known = {
      repos: [repo(APP, "acme-app"), repo(SITE, "acme-website", { status: "disconnected", statusReason: "suspended" })],
      changes: { open: answer([FASTER], { unread: [{ mountId: SITE, reason: "disconnected" }] }) },
    };
    const owner = await listAt("/code/open", known);
    expect(owner.text).toContain("acme-website · The GitHub app is suspended on GitHub.");
    expect(owner.link("Open Plugins")).toBe("/w/acme/plugins/github");
    expect((await listAt("/code/open", { ...known, role: "member" })).link("Open Plugins")).toBeNull();
  });

  it("offers a new change when nothing is open", async () => {
    const { text, buttons } = await listAt("/code/open", { changes: { open: answer([]) } });
    expect(text).toContain("Nothing open right now");
    expect(buttons).toContain("New change");
  });
});

describe("the other lists", () => {
  it("say what was merged, and that it is only what was made here", async () => {
    const merged = { ...change(213, "Exports keep customers' notes"), state: "merged" as const, ready: true };
    const { text, rows } = await listAt("/code/merged", { changes: { merged: answer([merged]) } });
    expect(text).toContain("Made in Otterflo.");
    expect(rows[0]).not.toContain("Ready");
    expect((await listAt("/code/merged", { changes: { merged: answer([]) } })).text).toContain("Nothing merged yet");
  });

  it("name every repository with what it is and how much is open in it", async () => {
    const known: Known = { repos: [...REPOS, repo("other", "tools", { teamId: "gen", status: "disconnected", summary: "Scripts for the team" })], changes: { open: answer([FASTER]) } };
    const { rows, links, link } = await listAt("/code/repositories", known);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("tools");
    expect(rows[0]).toContain("Scripts for the team");
    expect(rows[0]).toContain("Not connected");
    expect(rows[1]).toContain("1 open");
    expect(links[1]).toBe(`/w/acme/repos/${APP_SLUG}`);
    expect(link("Add a repository")).toBe("/w/acme/plugins/github");
    expect((await listAt("/code/repositories", { ...known, role: "member" })).link("Add a repository")).toBeNull();
  });
});

describe("Code while there is none", () => {
  const nothing = (status: object, role: "owner" | "member" = "owner"): Known => ({ repos: [], status, role, changes: { open: answer([]) } });

  it("has the one thing to do for an owner, and says who can for everyone else", async () => {
    const unconnected = { configured: true, installation: null };
    const owner = await listAt("/code", nothing(unconnected));
    expect(owner.title).toBe("No code here yet");
    expect(owner.link("Connect GitHub")).toBe("/w/acme/plugins/github");
    const member = await listAt("/code", nothing(unconnected, "member"));
    expect(member.text).toContain("An owner or an admin can connect GitHub.");
    expect(member.link("Connect GitHub")).toBeNull();
    expect((await listAt("/code/open", nothing({ configured: true, installation: { account: "acme" } }))).link("Add a repository")).toBe("/w/acme/plugins/github");
    expect((await listAt("/code/repositories", nothing({ configured: false, installation: null }))).title).toBe("GitHub isn't set up on this server");
  });
});
