import { createElement, type ReactElement, type RefObject } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArtboardHost } from "../artboard-host";
import { CanvasController } from "../canvas-controller";

/** What the host does once it is on the page: a server render leaves that out, so the test does it. */
const effects = vi.hoisted(() => [] as Array<() => unknown>);
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useLayoutEffect: (effect: () => unknown) => void effects.push(effect),
}));

/** Starts editing a drawn button's text in Safari: what it has selected then, and whether a press could focus the button. */
function editInSafari() {
  const button = { innerText: "Sign in", contentEditable: "inherit", tabIndex: 0, focus: () => {}, addEventListener: () => {} };
  let selected: unknown = null;
  // It takes no range in a shadow root.
  const selection = { removeAllRanges: () => void (selected = null), addRange: () => {}, selectAllChildren: (element: unknown) => void (selected = element) };
  vi.stubGlobal("document", { getSelection: () => selection, createRange: () => ({ selectNodeContents: () => {} }) });
  let drawn: ReactElement<{ ref: RefObject<unknown> }> | null = null;
  const Page = () => {
    const Host = (ArtboardHost as unknown as { type: (props: object) => typeof drawn }).type;
    const controller = Object.assign(new CanvasController(), { element: () => button });
    drawn = Host({ id: "k3f9x2ab", html: "", css: "", x: 0, y: 0, editing: "btn001", controller, onCommitText: () => {} });
    return null;
  };
  effects.length = 0;
  renderToStaticMarkup(createElement(Page));
  drawn!.props.ref.current = { shadowRoot: {} };
  // The last one is the edit; the ones before it draw.
  effects[effects.length - 1]!();
  return { button, selected };
}

afterEach(() => vi.unstubAllGlobals());

describe("a text edited where it stands, in Safari", () => {
  it("is selected, so what is typed replaces it", () => {
    const { button, selected } = editInSafari();
    expect(button.contentEditable).toBe("plaintext-only");
    expect(selected).toBe(button);
  });

  it("keeps the keyboard when it is a button's: Safari takes it from one that isn't marked as one to focus", () => {
    expect(editInSafari().button.tabIndex).toBe(-1);
  });
});
