import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { blankPage, type BlankPage } from "@/features/chats/beside/__tests__/blank-page";
import { useRowMenu } from "../use-row-menu";

let page: BlankPage;
let menu: ReturnType<typeof useRowMenu>;
const Menu = () => {
  menu = useRowMenu();
  return null;
};

beforeEach(async () => {
  page = blankPage();
  await page.draw(createElement(Menu));
  await page.after(() => menu.onOpenChange(true));
});
afterEach(() => page.leave());

/** Whether the menu is open still once everything had the key. `taken`: something did something with it. */
async function openAfter(key: string, mods: Partial<KeyboardEvent>, taken: boolean): Promise<boolean> {
  page.press(key, mods, taken);
  await page.after(() => new Promise((done) => setTimeout(done)));
  return menu.open;
}

describe("a menu of the workspace row", () => {
  it.each([
    ["⌘,", { metaKey: true }],
    ["⌃2", { ctrlKey: true }],
  ])("closes when a shortcut like %s does something", async (shortcut, mods) => {
    expect(await openAfter(shortcut[1]!, mods, true)).toBe(false);
  });

  it("stays open for its own keys, and for a shortcut nothing answers", async () => {
    expect(await openAfter("ArrowDown", {}, true)).toBe(true);
    expect(await openAfter("s", { metaKey: true }, false)).toBe(true);
  });

  it("waits for whoever hears the key after it", async () => {
    window.addEventListener("keydown", (event) => event.preventDefault());
    expect(await openAfter("k", { metaKey: true }, false)).toBe(false);
  });
});
