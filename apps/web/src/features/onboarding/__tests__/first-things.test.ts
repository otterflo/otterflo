import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankPage, type BlankPage } from "@/features/chats/beside/__tests__/blank-page";
import type { Team } from "@/lib/api/types";
import { emptyTree, loadTree, type TreeState } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { fixtureState } from "../fixtures";
import type { FirstDay } from "../first-day-rules";
import type { OnboardingState } from "../types";

/** The first things to ask for on Home: what a card puts in the message box, and what it never takes from it. */

const active = vi.hoisted(() => ({ id: "", readOnly: new Set<string>() }));
vi.mock("@/lib/api/use-workspace", async (original) => ({
  ...(await original<typeof import("@/lib/api/use-workspace")>()),
  useActiveWorkspace: () => ({ me: { user: { id: "u-blake" } }, workspace: { id: active.id, name: "Acme", role: "owner" } }),
}));
vi.mock("@/features/files/use-teams", () => ({
  useTeamsByRoot: () => ({ byRoot: new Map(), order: ["r-general", "r-support", "r-marketing"] }),
  useCanWrite: () => (rootId: string) => !active.readOnly.has(rootId),
}));
vi.mock("@/lib/storage/workspace-storage", () => ({ useTreeState: () => ({ nodes: new Map() }) }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ to, params, children }: { to: string; params?: Record<string, string>; children?: ReactNode }) => createElement("a", { href: to.replace("$page", params?.page ?? "") }, children),
}));

const { draftsOf } = await import("@/features/chats/drafts");
const { HOME_DRAFT } = await import("@/features/home/home-box");
const { FirstThings } = await import("../first-things");

const team = (id: string, name: string, icon: string, more: Partial<Team> = {}) =>
  ({ id: `t-${id}`, name, key: name.slice(0, 3).toUpperCase(), color: "teal", icon, rootId: `r-${id}`, isGeneral: false, memberCount: 1, isMember: true, ...more }) as Team;
const TEAMS = [team("general", "General", "home", { isGeneral: true }), team("support", "Customer Success", "support"), team("marketing", "Marketing", "megaphone")];
const FILES = loadTree(
  emptyTree,
  fullTree([
    node({ id: "r-general", kind: "folder", name: "General", path: "/General", parentId: null, rootId: "r-general" }),
    ...["/General/Company", "/General/Company/brand", "/General/Company/brand/logo.png", "/General/Company/brand/colors.md"].map((path) => {
      const names = path.split("/");
      return node({ id: path, kind: names.at(-1)!.includes(".") ? "file" : "folder", name: names.at(-1)!, path, parentId: names.length === 3 ? "r-general" : names.slice(0, -1).join("/"), rootId: "r-general" });
    }),
  ]),
);

let page: BlankPage;
let times = 0;
beforeEach(() => {
  page = blankPage();
  // Drafts outlive the page, so each test has a workspace of its own.
  active.id = `ws-${(times += 1)}`;
  active.readOnly.clear();
});
afterEach(() => page.leave());

const drafts = () => draftsOf(active.id);
const box = () => {
  const { text, suggested, cue, picks } = drafts().get(HOME_DRAFT);
  return { text, suggested, focused: cue, folder: picks.folder === undefined ? undefined : (picks.folder?.id ?? null) };
};
const draw = (more: { day?: FirstDay; setup?: OnboardingState | null; files?: TreeState; teams?: Team[] } = {}) =>
  page.draw(createElement(FirstThings, { day: more.day ?? "company", setup: more.setup === undefined ? fixtureState() : more.setup, files: more.files ?? FILES, teams: more.teams ?? TEAMS }));
const cards = () => page.body.querySelectorAll("[data-slot=start-card-control]");
const names = () => cards().map((card) => card.textContent);
const chosen = () => cards().findIndex((card) => card.getAttribute("aria-pressed") === "true");
/** React keeps a button's own props on the element, under a key of its own. */
const press = (button: ReturnType<typeof cards>[number]) => {
  const key = Object.keys(button).find((each) => each.startsWith("__reactProps"))!;
  return page.after(() => (button as unknown as Record<string, { onClick: () => void }>)[key]!.onClick());
};
const undo = () => page.body.querySelectorAll("button").find((button) => button.textContent === "Undo");

describe("the first things to ask for", () => {
  it("have the first one's words in the box, for its folder, and leave the focus where it is", async () => {
    await draw();
    expect(names()).toEqual(["Write a help article", "Draw a one-page pitch", "Plan a month of posts"]);
    expect(chosen()).toBe(0);
    expect(box()).toEqual({ text: expect.stringMatching(/^Write a help article/), suggested: true, focused: false, folder: "r-support" });
  });

  it("put another one's words and folder in its place, and the cursor with them", async () => {
    await draw();
    await press(cards()[1]!);
    expect(chosen()).toBe(1);
    expect(box()).toEqual({ text: expect.stringMatching(/^Draw a one-page pitch for Acme/), suggested: true, focused: true, folder: "r-marketing" });
    // Nobody wrote the first one's words, so there is nothing to bring back.
    expect(undo()).toBeUndefined();
  });

  it("leave what somebody wrote on Home before, and bring it back after a card took its place", async () => {
    drafts().write(HOME_DRAFT, "Look at the launch plan");
    drafts().pick(HOME_DRAFT, { folder: { kind: "team", id: "r-marketing", name: "Marketing", path: "/Marketing", teamId: "t-marketing" } });
    await draw();
    expect([chosen(), box().text, box().folder]).toEqual([-1, "Look at the launch plan", "r-marketing"]);
    await press(cards()[0]!);
    expect(page.body.textContent).toContain("Your words were replaced.");
    // From card to card it is still what they wrote that comes back, not the card before.
    await press(cards()[1]!);
    await press(undo()!);
    expect([chosen(), box().text, box().suggested, box().folder]).toEqual([-1, "Look at the launch plan", false, "r-marketing"]);
    expect(page.body.textContent).not.toContain("Your words were replaced.");
  });

  it("never bring older words back over newer ones", async () => {
    drafts().write(HOME_DRAFT, "Look at the launch plan");
    await draw();
    await press(cards()[0]!);
    await page.after(() => drafts().write(HOME_DRAFT, "Something else altogether"));
    expect(undo()).toBeUndefined();
    await press(cards()[1]!);
    await press(undo()!);
    expect(box().text).toBe("Something else altogether");
  });

  it("keep the ring while their words are only changed a little", async () => {
    await draw();
    await page.after(() => drafts().write(HOME_DRAFT, `${box().text} Keep it short.`));
    expect(chosen()).toBe(0);
    await page.after(() => drafts().write(HOME_DRAFT, "What is in General?"));
    expect(chosen()).toBe(-1);
  });

  it("don't come back into a box that somebody emptied", async () => {
    await draw();
    await page.after(() => drafts().write(HOME_DRAFT, ""));
    await draw({ setup: fixtureState({ knowledge: { status: "finished", runId: "run-1", chatId: "chat-1" } }) });
    expect([chosen(), box().text]).toEqual([-1, ""]);
  });

  it("take their words with them when Home closes, but never somebody's own", async () => {
    await draw();
    await page.draw(createElement("p"));
    expect(box().text).toBe("");
    await draw();
    await page.after(() => drafts().write(HOME_DRAFT, `${box().text} Keep it short.`));
    await page.draw(createElement("p"));
    expect(box().text).toMatch(/Keep it short\.$/);
  });

  it("keep a folder that was picked before", async () => {
    drafts().pick(HOME_DRAFT, { folder: null });
    await draw();
    expect(box().folder).toBeNull();
    expect(box().text).toMatch(/^Write a help article/);
  });

  it("change nothing while the message is on its way", async () => {
    await draw();
    await page.after(() => drafts().take(HOME_DRAFT, { held: true }));
    const sent = box().text;
    await press(cards()[1]!);
    expect(box().text).toBe(sent);
  });

  it("promise the logo and colors only while they are in the workspace", async () => {
    await draw();
    expect(page.body.textContent).toContain("With your logo and colors");
    await draw({ files: loadTree(emptyTree, fullTree([])) });
    expect(page.body.textContent).not.toContain("With your");
  });

  it("say that the agent needs a model, only where that is known", async () => {
    await draw({ setup: fixtureState({ model: { usable: false } }) });
    expect(page.body.textContent).toContain("Otterflo needs a model before it can answer. Add one");
    expect(page.body.querySelectorAll("a").at(-1)!.getAttribute("href")).toContain("models");
    await draw({ setup: null, day: "empty" });
    expect(page.body.textContent).not.toContain("needs a model");
  });

  it("show somebody who joined around, over every folder they can open", async () => {
    await draw({ day: "joined", setup: null });
    expect(names()).toEqual(["Show me around", "Plan my week as tasks"]);
    expect(box()).toMatchObject({ text: expect.stringMatching(/^Show me around Acme/), folder: null });
  });

  it("ask an agent to make something only where the person could change it", async () => {
    active.readOnly.add("r-support");
    await draw();
    expect(names()).toEqual(["Draw a one-page pitch", "Plan a month of posts"]);
    expect(box()).toMatchObject({ text: expect.stringMatching(/^Draw a one-page pitch/), folder: "r-marketing" });
  });

  it("only show around whoever can read and no more", async () => {
    for (const { rootId } of TEAMS) active.readOnly.add(rootId);
    await draw({ day: "joined", setup: null });
    expect(names()).toEqual(["Show me around"]);
  });

  it("aren't there for somebody without a team folder, and leave the box empty", async () => {
    for (const { rootId } of TEAMS) active.readOnly.add(rootId);
    for (const day of ["joined", "empty"] as const) {
      await draw({ day, setup: null, teams: [] });
      expect(page.body.textContent).toBe("");
      expect(box().text).toBe("");
    }
  });
});
