import { createElement, type ReactElement, type RefObject } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArtboardHost } from "../artboard-host";
import { CanvasController } from "../canvas-controller";

/** What the host does once it is on the page: a server render leaves that out, so the test does it. */
const effects = vi.hoisted(() => [] as Array<() => unknown>);
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useLayoutEffect: (effect: () => unknown) => void effects.push(effect),
}));

const id = "k3f9x2ab";

/** A headline being edited on the canvas, with as much of the page as that asks about: who has the keyboard. */
function editHeadline() {
  let keyboard = "";
  const listeners = new Map<string, (event: unknown) => void>();
  const take = (who: string) => {
    const left = keyboard;
    keyboard = who;
    if (left === "headline" && who !== "headline") listeners.get("blur")?.({});
  };
  const headline = {
    innerText: "Welcome back",
    contentEditable: "inherit",
    focus: () => take("headline"),
    closest: () => null,
    addEventListener: (type: string, listener: (event: unknown) => void) => void listeners.set(type, listener),
  };
  const host = {
    shadowRoot: {
      get activeElement() {
        return keyboard === "headline" ? headline : null;
      },
    },
    closest: (selector: string) => (selector === "[tabindex]" ? { focus: () => take("canvas") } : null),
  };
  const onCommitText = vi.fn();
  const controller = Object.assign(new CanvasController(), { element: () => headline });
  let drawn: ReactElement<{ ref: RefObject<unknown> }> | null = null;
  const Page = () => {
    const Host = (ArtboardHost as unknown as { type: (props: object) => typeof drawn }).type;
    drawn = Host({ id, html: "", css: "", x: 0, y: 0, editing: "head01", controller, onCommitText });
    return null;
  };
  effects.length = 0;
  renderToStaticMarkup(createElement(Page));
  drawn!.props.ref.current = host;
  // The last one is the edit; the ones before it draw.
  effects[effects.length - 1]!();
  return {
    onCommitText,
    take,
    type: (text: string) => void (headline.innerText = text),
    key: (key: string) => listeners.get("keydown")?.({ key, metaKey: false, ctrlKey: false, stopPropagation: () => {}, preventDefault: () => {} }),
    keyboard: () => keyboard,
  };
}

beforeEach(() => vi.stubGlobal("document", { getSelection: () => null, createRange: () => ({ selectNodeContents: () => {} }) }));
afterEach(() => vi.unstubAllGlobals());

describe("a text edited where it stands", () => {
  it("gives the keyboard back to the canvas when Esc ends the edit", () => {
    const edit = editHeadline();
    expect(edit.keyboard()).toBe("headline");
    edit.type("Hello");
    edit.key("Escape");
    expect(edit.onCommitText).toHaveBeenCalledExactlyOnceWith(id, "head01", "Hello");
    expect(edit.keyboard()).toBe("canvas");
  });

  it("leaves the keyboard with what was pressed when that ends the edit", () => {
    const edit = editHeadline();
    edit.type("Hello");
    edit.take("a field in the inspector");
    expect(edit.onCommitText).toHaveBeenCalledExactlyOnceWith(id, "head01", "Hello");
    expect(edit.keyboard()).toBe("a field in the inspector");
  });
});
