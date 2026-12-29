import { createElement as h } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { keyPage } from "@/test/key-page";
import { NEW_CHAT_KEY, PageKey } from "../new-chat-key";

let page: Awaited<ReturnType<typeof keyPage>> | undefined;
afterEach(() => {
  page?.leave();
  page = undefined;
});

/** A page whose ··· has "Use in a new chat", a field on it, the chat beside it and maybe a dialog over it. */
async function open(dialog = false) {
  const onPress = vi.fn();
  page = await keyPage(
    h(
      "div",
      null,
      h("div", { "data-shortcut-scope": "page" }, h(PageKey, { keys: NEW_CHAT_KEY, onPress }), h("input", { id: "sql" })),
      h("div", null, h("textarea", { id: "message" })),
      dialog ? h("div", { "data-shortcut-scope": "modal", "data-open": "" }, h("input", { id: "new-name" })) : null,
    ),
  );
  return { page, onPress };
}

it("starts a chat about the thing from its page, with the menu closed", async () => {
  const { page, onPress } = await open();
  expect(await page.press("mod+enter")).toBe(true);
  expect(onPress).toHaveBeenCalledOnce();
});

it.each(["message", "sql"])("leaves ⌘↵ to %s while someone types there", async (where) => {
  const { page, onPress } = await open();
  await page.focus(where);
  expect(await page.press("mod+enter")).toBe(false);
  expect(onPress).not.toHaveBeenCalled();
});

it.each([null, "new-name"])("does nothing under a dialog, with the cursor at %s", async (where) => {
  const { page, onPress } = await open(true);
  await page.focus(where);
  expect(await page.press("mod+enter")).toBe(false);
  expect(onPress).not.toHaveBeenCalled();
});
