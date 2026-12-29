import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { doneOnEnter } from "../setup-parts";
import { WebsiteField } from "../website-field";

type Input = ReactElement<{ onKeyDownCapture?: (event: object) => void; onKeyDown: (event: object) => void }>;

/** The field as React holds it, to press its keys. `left`: it isn't in use anymore. */
function field(props: Partial<Parameters<typeof WebsiteField>[0]>) {
  const onRead = vi.fn();
  const box = WebsiteField({ ref: null, value: "", mark: null, unread: false, invalid: false, onChange: () => {}, onRead, ...props }) as ReactElement<{ children: ReactNode }>;
  const input = [box.props.children].flat().find((child): child is Input => isValidElement(child) && child.type === "input")!;
  const press = (key: string, more: object = {}) => {
    const left = vi.fn();
    const event = { key, metaKey: false, ctrlKey: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), currentTarget: { blur: left }, ...more };
    input.props.onKeyDownCapture?.(event);
    if (!event.stopPropagation.mock.calls.length) input.props.onKeyDown(event);
    return { left: left.mock.calls.length > 0, page: event.preventDefault.mock.calls.length === 0 };
  };
  return { press, onRead };
}

describe("the website's field", () => {
  it("keeps a new address at the first Escape: it only leaves the field", () => {
    expect(field({ value: "boats.example", mark: "unread", unread: true }).press("Escape")).toEqual({ left: true, page: false });
    // Also while another one is still being read.
    expect(field({ value: "boats.example", mark: "reading", unread: true }).press("Escape")).toEqual({ left: true, page: false });
  });

  it("leaves Escape to the page when nothing would be lost", () => {
    expect(field({}).press("Escape")).toEqual({ left: false, page: true });
    expect(field({ value: "acme.example", mark: "read" }).press("Escape")).toEqual({ left: false, page: true });
  });

  it("reads what is in it at Enter, and leaves ⌘↵ to Continue", () => {
    const { press, onRead } = field({ value: "boats.example", mark: "unread", unread: true });
    expect(press("Enter", { metaKey: true }).page).toBe(true);
    expect(onRead).not.toHaveBeenCalled();
    expect(press("Enter").page).toBe(false);
    expect(onRead).toHaveBeenCalledOnce();
  });

  it("leaves the keys of a word that is being composed to it, in Safari too", () => {
    const { press, onRead } = field({ value: "boats.example", mark: "unread", unread: true });
    for (const nativeEvent of [{ isComposing: true }, { isComposing: false, keyCode: 229 }]) {
      expect(press("Enter", { nativeEvent })).toEqual({ left: false, page: true });
      expect(press("Escape", { nativeEvent })).toEqual({ left: false, page: true });
    }
    expect(onRead).not.toHaveBeenCalled();
  });
});

describe("a small window over the page", () => {
  const press = (more: object) => {
    const [close, goOn] = [vi.fn(), vi.fn()];
    doneOnEnter({ key: "Enter", metaKey: false, ctrlKey: false, nativeEvent: { isComposing: false }, preventDefault: () => undefined, ...more } as never, close, goOn);
    return [close.mock.calls.length, goOn.mock.calls.length];
  };

  it("closes at Enter, and goes on with the page at ⌘↵", () => {
    expect(press({})).toEqual([1, 0]);
    expect(press({ metaKey: true })).toEqual([1, 1]);
    expect(press({ ctrlKey: true })).toEqual([1, 1]);
  });

  it("stays open for every other key, and while a word is being composed", () => {
    expect(press({ key: "a" })).toEqual([0, 0]);
    expect(press({ nativeEvent: { isComposing: true } })).toEqual([0, 0]);
  });
});
