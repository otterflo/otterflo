import { cloneElement, createElement, Fragment, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PullScope } from "@/features/github/pull/context";
import { createFakePullApi, fakeState, NOW, PAGE_READY, WHERE } from "@/features/github/pull/fixtures";
import type { PullPage } from "@/features/github/pull/types";
import { smallDom } from "@/test/small-dom";
import type { ChangeActs } from "../change-acts";

const request = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/lib/api", () => ({ api: { request } }));
// The menu is drawn open, so a test can read it.
vi.mock("@otterflo/ui/components/dropdown-menu", async (original) => {
  const inside = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children);
  const item = ({ render, disabled, children }: { render?: ReactElement; disabled?: boolean; children?: ReactNode }) =>
    cloneElement(render ?? createElement("div"), { role: "menuitem", "data-gray": disabled ? "yes" : "no" } as object, children);
  return {
    ...(await original<typeof import("@otterflo/ui/components/dropdown-menu")>()),
    DropdownMenu: inside,
    DropdownMenuTrigger: inside,
    DropdownMenuContent: inside,
    DropdownMenuSub: inside,
    DropdownMenuSubTrigger: item,
    DropdownMenuSubContent: inside,
    DropdownMenuItem: item,
    DropdownMenuCheckboxItem: item,
    DropdownMenuSeparator: () => null,
    DropdownMenuRadioGroup: inside,
    DropdownMenuRadioItem: () => null,
  };
});
const { ChangeMenu } = await import("../change-menu");
const { codeApi } = await import("../api");

const nothing = () => undefined;
const ACTS = { going: null, method: "squash", setMethod: nothing, run: nothing } as unknown as ChangeActs;

function menu(page: PullPage) {
  const element = createElement(ChangeMenu, { acts: ACTS, address: () => "", onTitle: nothing, onAbout: nothing, panel: null, onPanel: nothing, onComments: nothing, onTakeBack: nothing });
  const dom = smallDom(renderToStaticMarkup(createElement(PullScope, { value: { api: createFakePullApi(fakeState(page)), where: WHERE, page, now: NOW }, children: element })));
  const items = dom.querySelectorAll("[role=menuitem]");
  const named = (gray: string) => items.filter((each) => each.getAttribute("data-gray") === gray).map((each) => each.textContent);
  return { can: named("no"), cant: named("yes"), why: dom.querySelector("[data-why]")?.textContent ?? null };
}

describe("everything else that can be done with a change", () => {
  it("is all there for who may, and nothing needs a reason", () => {
    const { can, cant, why } = menu(PAGE_READY);
    expect(can).toEqual(expect.arrayContaining(["Ask for a review…", "Edit title", "Edit description", "How it merges", "Close without merging"]));
    expect(can).not.toContain("Take it back");
    expect(cant).toEqual([]);
    expect(why).toBeNull();
  });

  it("is gray with one reason for who may not", () => {
    const no = { allowed: false, reason: "Only people in Development can change this.", actsAs: null };
    const { can } = PAGE_READY.viewer;
    const { cant, why } = menu({ ...PAGE_READY, viewer: { ...PAGE_READY.viewer, can: { ...can, edit: no, close: no, merge: no, request_reviewers: no } } });
    expect(cant).toEqual(["Ask for a review…", "Edit title", "Edit description", "Close without merging"]);
    expect(why).toBe("Only people in Development can change this.");
  });

  it("of a merged one has the way to take it back, and nothing that merges or closes", () => {
    const { can, cant } = menu({ ...PAGE_READY, state: "merged" });
    expect(can).toContain("Take it back");
    expect([...can, ...cant]).not.toEqual(expect.arrayContaining(["Close without merging"]));
    expect([...can, ...cant]).not.toEqual(expect.arrayContaining(["How it merges"]));
  });
});

it("what is asked of a task's agent goes on that task, with the words as the person's comment", async () => {
  await codeApi.goOn("ws 1", "DEV-52", { agent: "otterflo", note: "Keep the old name." });
  expect(request).toHaveBeenCalledWith("POST", "/v1/tasks/DEV-52/runs?workspaceId=ws%201", { agent: "otterflo", note: "Keep the old name." });
});
