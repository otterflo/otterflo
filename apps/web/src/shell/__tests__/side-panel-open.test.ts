import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNarrowWindowKey, useSidePanelOpen } from "../side-panel-open";

const KEY = "otterflo.shell.side-panel";

/** What the device keeps, whether the window is under 768px, and who listens for keys on the document. */
let kept: Record<string, string> = {};
let narrow = false;
let listeners: Array<(event: KeyboardEvent) => void> = [];
let panel: ReturnType<typeof useSidePanelOpen>;
let show: (hasPanel: boolean) => void;
let leave: () => void;

beforeEach(() => {
  kept = {};
  narrow = false;
  listeners = [];
  // Real React on a page that is only what it needs to run effects: nothing is drawn.
  const nothing = () => undefined;
  const document: Record<string, unknown> = {
    activeElement: null,
    addEventListener: (kind: string, listener: (event: KeyboardEvent) => void) => void (kind === "keydown" && listeners.push(listener)),
    removeEventListener: (_kind: string, listener: (event: KeyboardEvent) => void) => void (listeners = listeners.filter((each) => each !== listener)),
  };
  const window = {
    document,
    HTMLIFrameElement: class {},
    matchMedia: () => ({ matches: narrow, addEventListener: nothing, removeEventListener: nothing }),
    addEventListener: nothing,
    removeEventListener: nothing,
  };
  document.defaultView = window;
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept[key] ?? null, setItem: (key: string, value: string) => void (kept[key] = value) });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = { nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document, addEventListener: nothing, removeEventListener: nothing };
  const root = createRoot(container as unknown as HTMLElement);
  const Section = ({ hasPanel }: { hasPanel: boolean }) => {
    panel = useSidePanelOpen(hasPanel);
    useNarrowWindowKey(panel.toggle);
    return null;
  };
  show = (hasPanel) => act(() => root.render(createElement(Section, { hasPanel })));
  leave = () => act(() => root.unmount());
});
afterEach(() => {
  leave();
  vi.unstubAllGlobals();
});

const press = (key: Partial<KeyboardEvent>) =>
  act(() => {
    for (const listener of [...listeners]) listener({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...key } as KeyboardEvent);
  });
const commandB = { key: "b", code: "KeyB", metaKey: true };

describe("whether the side panel is open", () => {
  it("is open to start with, and one choice for every section, kept on this device", () => {
    show(true);
    expect(panel.open).toBe(true);
    act(() => panel.toggle());
    expect([panel.open, kept[KEY]]).toEqual([false, "false"]);
    act(() => panel.set(true));
    expect([panel.open, kept[KEY]]).toEqual([true, "true"]);
  });

  it("stays as it was in a section without a side panel, for the next one", () => {
    show(false);
    act(() => panel.set(false));
    act(() => panel.toggle());
    show(true);
    expect([panel.open, kept[KEY]]).toEqual([true, "true"]);

    act(() => panel.toggle());
    show(false);
    act(() => panel.toggle());
    show(true);
    expect([panel.open, kept[KEY]]).toEqual([false, "false"]);
  });
});

describe("⌘B in a window under 768px", () => {
  it("hides and shows the panel, once a press", () => {
    narrow = true;
    show(true);
    press(commandB);
    expect(panel.open).toBe(false);
    press(commandB);
    expect(panel.open).toBe(true);
    press({ ...commandB, altKey: true });
    press({ ...commandB, metaKey: false });
    expect(panel.open).toBe(true);
  });

  it("leaves the panel alone where the key made words bold", () => {
    narrow = true;
    show(true);
    press({ ...commandB, defaultPrevented: true });
    expect(panel.open).toBe(true);
  });

  it("does nothing in a section without one", () => {
    narrow = true;
    show(false);
    press(commandB);
    show(true);
    expect(panel.open).toBe(true);
  });

  it("is left to the sidebar parts in a wider one", () => {
    show(true);
    press(commandB);
    expect(panel.open).toBe(true);
    expect(listeners).toHaveLength(0);
  });

  it("stops listening when the frame goes", () => {
    narrow = true;
    show(true);
    expect(listeners).toHaveLength(1);
    show(false);
    expect(listeners).toHaveLength(1);
    leave();
    expect(listeners).toHaveLength(0);
  });
});
