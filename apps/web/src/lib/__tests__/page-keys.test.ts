import { createElement as h, useRef, type RefObject } from "react";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keyPage } from "@/test/key-page";
import { typesElsewhere, usePageKey } from "../page-keys";

/** A button with a key, bound the way `Button` binds its `shortcut`. */
function KeyButton({ keys, own, onPress }: { keys: string; own?: RefObject<HTMLElement | null>; onPress: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const key = usePageKey(keys, own);
  useShortcut(ref, key, onPress);
  return h("button", { ref, id: "button", title: key });
}

/** A form with the button and a field, another field, a chat beside the page, and maybe a dialog over it. */
function Page({ keys, onPress, dialog = false }: { keys: string; onPress: () => void; dialog?: boolean }) {
  const form = useRef<HTMLDivElement>(null);
  return h(
    "div",
    null,
    h(
      "div",
      { "data-shortcut-scope": "page" },
      h("div", { ref: form }, h("input", { id: "its-field" }), h(KeyButton, { keys, own: form, onPress })),
      h("textarea", { id: "another-field" }),
      h("button", { id: "another-button" }),
    ),
    h("div", null, h("textarea", { id: "message" })),
    dialog ? h("div", { "data-shortcut-scope": "modal", "data-open": "" }, h("input", { id: "in-the-dialog" }), h("button", { id: "its-button" })) : null,
  );
}

let page: Awaited<ReturnType<typeof keyPage>> | undefined;
afterEach(() => {
  page?.leave();
  page = undefined;
});

/** Every key a page under Plugins or in Settings has. */
describe.each(["mod+enter", "mod+s", "mod+r", "mod+d", "mod+backspace", "shift+mod+c", "escape"])("%s on a page", (keys) => {
  const open = async (dialog = false) => {
    const onPress = vi.fn();
    page = await keyPage(h(Page, { keys, onPress, dialog }));
    return { page, onPress };
  };

  it.each([null, "its-field", "another-button"])("works with the cursor at %s", async (where) => {
    const { page, onPress } = await open();
    await page.focus(where);
    expect(await page.press(keys)).toBe(true);
    expect(onPress).toHaveBeenCalledOnce();
    expect(page.find("button").getAttribute("title")).toBe(keys);
  });

  it.each(["another-field", "message"])("leaves the key to %s, and doesn't name it meanwhile", async (where) => {
    const { page, onPress } = await open();
    await page.focus(where);
    expect(await page.press(keys)).toBe(false);
    expect(onPress).not.toHaveBeenCalled();
    expect(page.find("button").getAttribute("title")).toBeNull();
    await page.focus(null);
    await page.press(keys);
    expect(onPress).toHaveBeenCalledOnce();
  });

  it.each(["in-the-dialog", "its-button", null])("stays away while a dialog is open, with the cursor at %s", async (where) => {
    const { page, onPress } = await open(true);
    await page.focus(where);
    expect(await page.press(keys)).toBe(false);
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe("typesElsewhere", () => {
  const field = { closest: () => null, tagName: "INPUT", type: "text" } as unknown as Element;
  it("is about fields to type in, not about what is only focused", () => {
    expect(typesElsewhere(null)).toBe(false);
    expect(typesElsewhere({ closest: () => null, tagName: "BUTTON" } as unknown as Element)).toBe(false);
    expect(typesElsewhere({ closest: () => null, tagName: "INPUT", type: "checkbox" } as unknown as Element)).toBe(false);
    expect(typesElsewhere(field)).toBe(true);
    expect(typesElsewhere({ closest: () => null, tagName: "DIV", isContentEditable: true } as unknown as Element)).toBe(true);
  });

  it("isn't true in a field of the form the key is for", () => {
    expect(typesElsewhere(field, { contains: (other) => other === (field as unknown as Node) })).toBe(false);
    expect(typesElsewhere(field, { contains: () => false })).toBe(true);
    expect(typesElsewhere(field, null)).toBe(true);
  });
});
