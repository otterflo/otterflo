import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankPage, type BlankPage } from "@/features/chats/beside/__tests__/blank-page";
import { FrameParts } from "../frame-parts";

/** What the notices say, in their order. */
const said = vi.hoisted(() => [] as string[]);
vi.mock("@otterflo/ui/components/sonner", () => {
  const say = (words: string, { action }: { action?: { label: string } } = {}) => said.push([words, action?.label].filter(Boolean).join(": "));
  return { toast: Object.assign(say, { error: say }) };
});

/** What follows the connection (./page-code.test.ts) is told to do once there is one. */
const connection = vi.hoisted(() => ({ back: async () => undefined as unknown }));
vi.mock("../page-code", async (original) => ({
  ...(await original<typeof import("../page-code")>()),
  followConnection: (openAgain: () => Promise<unknown>) => {
    connection.back = openAgain;
    return () => undefined;
  },
}));

let [online, broken] = [true, true];
let page: BlankPage;

const Tasks = () => {
  if (broken) throw new TypeError("Failed to fetch dynamically imported module");
  return createElement("p", null, "New task");
};
const parts = [() => createElement("p", null, "Runs"), Tasks, () => createElement("p", null, "Help")];
const shown = () => page.body.querySelectorAll("p").map((each) => each.textContent);

beforeEach(() => {
  [online, broken] = [true, true];
  said.length = 0;
  page = blankPage();
  vi.stubGlobal("navigator", {
    get onLine() {
      return online;
    },
  });
  // React says each caught error in the console.
  vi.spyOn(console, "error").mockReturnValue(undefined);
});
afterEach(() => {
  page.leave();
  vi.restoreAllMocks();
});

describe("what features add to the frame", () => {
  it("fails one by one: a notice says so, and the others go on", async () => {
    await page.draw(createElement(FrameParts, { parts }));
    expect(shown()).toEqual(["Runs", "Help"]);
    expect(said).toEqual(["Something went wrong: Try again"]);
  });

  it("says why while offline, and has another go once there is a connection", async () => {
    online = false;
    await page.draw(createElement(FrameParts, { parts }));
    expect(shown()).toEqual(["Runs", "Help"]);
    expect(said).toEqual(["You’re offline"]);
    [online, broken] = [true, false];
    await page.after(connection.back);
    expect(shown()).toEqual(["Runs", "New task", "Help"]);
    expect(said).toHaveLength(1);
  });
});
