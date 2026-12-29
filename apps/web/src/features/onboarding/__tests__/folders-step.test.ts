import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageAt } from "@/features/auth/__tests__/page-at";
import { settingsKeys } from "@/features/settings/api";
import { queryKeys } from "@/lib/api/queries";
import { onboardingKeys } from "../api";
import { fixtureState } from "../fixtures";
import { FolderRow, People, ROWS } from "../folders-sheet";
import { FoldersStep } from "../folders-step";
import { rowsFromSuggestions } from "../teams";

const suggested = [
  { key: "product", name: "Product", color: "indigo", icon: "code", starters: [], on: true, note: null },
  { key: "sales", name: "Sales", color: "violet", icon: "chart", starters: [], on: true, note: null },
];
const colleague = (userId: string, name: string) => ({ userId, name, email: `${name.split(" ")[0]!.toLowerCase()}@acme.example`, image: null });
const riley = colleague("u2", "Riley Moore");
const dana = colleague("u3", "Dana Brooks");

let kept: Record<string, string> = {};
beforeEach(() => {
  kept = {};
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept[key] ?? null, setItem: () => undefined, removeItem: () => undefined });
});
afterEach(() => vi.unstubAllGlobals());

/** The step as it is first drawn, with these colleagues, who of them has an invitation already, and what was picked before. */
async function step(colleagues: object[], invited: string[] = [], draft?: object) {
  if (draft) kept["otterflo.onboarding.draft.u1.w1.folders"] = JSON.stringify({ at: Date.now(), draft });
  const state = fixtureState({ workspaceId: "w1", step: "teams" });
  const page = () => createElement(FoldersStep, { person: { id: "u1", email: "sam@acme.example" }, state });
  return pageAt("/onboarding", page, [
    [onboardingKeys.teams("w1"), { businessType: "software", suggested }],
    [queryKeys.teams("w1"), [{ id: "t0", name: "General", color: "saffron", icon: "people", isGeneral: true }]],
    [onboardingKeys.people("w1"), { domain: "acme.example", domainJoin: { domain: null, available: false, enabled: false }, suggested: colleagues }],
    [settingsKeys.invitations("w1"), invited.map((email) => ({ id: email, email, role: "member" }))],
  ]);
}

describe("colleagues who are on Otterflo already", () => {
  it("are all invited, and can all be left out at once", async () => {
    expect((await step([riley, dana])).text).toMatch(/2 invitations .*Already on Otterflo Invite none /);
    const nobody = [riley, dana].map(({ userId }) => ({ userId, checked: false, role: "member", folder: null }));
    expect((await step([riley, dana], [], { picks: nobody })).text).toMatch(/Optional .*Already on Otterflo Invite all /);
  });

  it("have their own tick when there is only one of them to decide about", async () => {
    for (const { text } of [await step([riley]), await step([riley, dana], ["dana@acme.example"])]) {
      expect(text).toContain("1 invitation");
      expect(text).not.toContain("Invite none");
    }
  });
});

describe("what isn't an address", () => {
  it("still says so after a reload, so that Continue doesn't take it for somebody at the company", async () => {
    const problem = "“Cole” isn't an email address.";
    expect((await step([], [], { text: "Cole", problem })).text).toContain(problem);
    expect((await step([], [], { text: "Cole" })).text).not.toContain("isn't an email address");
  });
});

describe("the people's list", () => {
  /** How high it may get, in pixels: its `max-height`, with the numbers filled in. */
  const room = (typed: number, colleagues: number) => {
    const rows = (count: number, who: string) => Array.from({ length: count }, (_, at) => createElement("li", { key: `${who} ${at}` }));
    const html = renderToStaticMarkup(createElement(People, { typed: rows(typed, "typed"), colleagues: rows(colleagues, "colleague"), newest: null, many: false }));
    const sizes = Object.fromEntries([...`${ROWS} ${/style="([^"]*)"/.exec(html)![1]}`.matchAll(/--(\w+):(\d+)/g)].map(([, name, size]) => [name, size]));
    const sum = /max-h-\[calc\((.+?)\)\]/.exec(html)![1]!.replace(/var\(--(\w+)\)/g, (_, name: string) => sizes[name]!);
    return sum.split(/(?=[+-])/).reduce((total, part) => total + part.split("*").reduce((product, factor) => product * Number(factor), 1), 0);
  };

  it("is as high as its rows, so that what stands under it is on a line with the folders", () => {
    const list = (count: number) => count * 48 + (count - 1) * 6;
    expect(room(4, 0)).toBe(list(4));
    expect(room(0, 3)).toBe(28 + list(3));
    expect(room(2, 2)).toBe(list(2) + 28 + list(2));
  });
});

describe("a folder's name that can't be used", () => {
  it("is told to somebody who hears the page, at the field", () => {
    const row = rowsFromSuggestions(suggested as never)[0]!;
    const nothing = () => undefined;
    const drawn = (problem: string | undefined) =>
      renderToStaticMarkup(createElement(FolderRow, { row, problem, many: false, editing: true, full: false, onToggle: nothing, onRename: nothing, onEdit: nothing, onDone: nothing }));
    const html = drawn("Two teams can't share a name.");
    const id = /<input[^>]*aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`<span id="${id}"`);
    expect(html).toMatch(/<input[^>]*aria-invalid="true"/);
    expect(drawn(undefined)).not.toContain("aria-describedby=");
  });
});
