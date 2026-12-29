import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";

/*
 * As much of a browser's page as React needs to put boxes on it, so its effects run: for what is
 * built once and stays, and for the keys the window hears. Nothing is laid out or painted here.
 */

/** A box on the page. */
export class Box {
  readonly nodeType = 1;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly attributes = new Map<string, string>();
  readonly childNodes: (Box | Words)[] = [];
  parentNode: Box | null = null;
  readonly style = { setProperty: () => undefined, removeProperty: () => undefined };
  readonly dataset: Record<string, string> = {};
  readonly clientWidth = 0;
  readonly scrollWidth = 0;

  constructor(
    readonly ownerDocument: object,
    readonly localName: string,
  ) {}

  get tagName() {
    return this.localName.toUpperCase();
  }
  get nodeName() {
    return this.tagName;
  }
  get isConnected(): boolean {
    return this.parentNode ? this.parentNode.isConnected : this.localName === "body";
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get textContent(): string {
    return this.childNodes.map((each) => each.textContent).join("");
  }
  set textContent(text: string) {
    this.childNodes.splice(0, this.childNodes.length, ...(text ? [new Words(text)] : []));
  }

  setAttribute(name: string, value: unknown) {
    this.attributes.set(name, String(value));
    if (name === "hidden" || name === "inert") this.loseFocus();
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name: string) {
    return this.attributes.has(name);
  }
  addEventListener() {}
  removeEventListener() {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 0, height: 0 };
  }

  appendChild(child: Box | Words) {
    return this.insertBefore(child, null);
  }
  insertBefore(child: Box | Words, next: Box | Words | null) {
    child.parentNode?.removeChild(child);
    const index = next ? this.childNodes.indexOf(next) : -1;
    this.childNodes.splice(index === -1 ? this.childNodes.length : index, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child: Box | Words) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    if (child instanceof Box) child.loseFocus();
    return child;
  }
  /** Nobody can be in what is gone or hidden: nothing has the focus then. */
  private loseFocus() {
    const page = this.ownerDocument as FocusedPage;
    if (this.contains(page.activeElement)) page.activeElement = page.body;
  }

  focus() {
    const page = this.ownerDocument as FocusedPage;
    const from = page.activeElement;
    if (from === this) return;
    page.activeElement = this;
    page.startsAt = this;
    page.tell("focusin", { target: this, relatedTarget: from === page.body ? null : from });
  }
  /** Nothing has the focus then, and Tab goes on from here. */
  blur() {
    const page = this.ownerDocument as FocusedPage;
    if (page.activeElement === this) page.activeElement = page.body;
  }
  contains(other: Box | null): boolean {
    for (let each = other; each; each = each.parentNode) if (each === this) return true;
    return false;
  }
  matches(selector: string): boolean {
    return selector.split(",").some((one) => fits(this, one.trim().split(/\s+/)));
  }
  closest(selector: string): Box | null {
    return this.matches(selector) ? this : (this.parentNode?.closest(selector) ?? null);
  }
  querySelectorAll(selector: string): Box[] {
    return this.childNodes.flatMap((child) => (child instanceof Box ? [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)] : []));
  }
  querySelector(selector: string): Box | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

/** What a box asks of the page it is on. */
interface FocusedPage {
  body: Box;
  activeElement: Box;
  /** What had the focus last: where Tab goes on from. */
  startsAt?: Box;
  /** Tells what the window listens for. */
  tell: (kind: string, event: object) => void;
}

class Words {
  readonly nodeType = 3;
  parentNode: Box | null = null;
  constructor(public textContent: string) {}
  get nodeValue() {
    return this.textContent;
  }
  set nodeValue(text: string) {
    this.textContent = text;
  }
}

/** Whether a box is what the last word of a selector names, inside what the ones before it do: names, `[attribute]` and `[attribute=value]`. */
function fits(box: Box, words: readonly string[]): boolean {
  const last = words.at(-1)!;
  const name = /^[a-z][a-z0-9]*/.exec(last)?.[0];
  if (name && name !== box.localName) return false;
  for (const [, attribute, , value] of last.matchAll(/\[([\w-]+)(=["']?([^\]"']*)["']?)?\]/g)) {
    if (!box.hasAttribute(attribute!) || (value !== undefined && box.getAttribute(attribute!) !== value)) return false;
  }
  const around = words.slice(0, -1);
  if (around.length === 0) return true;
  for (let each = box.parentNode; each; each = each.parentNode) if (fits(each, around)) return true;
  return false;
}

export interface BlankPage {
  body: Box;
  /** Draws something on it, once more when it is there already. */
  draw: (element: ReactElement) => Promise<void>;
  /** Presses a key with the focus where it is; answers whether something took it. `taken`: a control nearer to it had it first. */
  press: (key: string, mods?: Partial<KeyboardEvent>, taken?: boolean) => boolean;
  release: (key: string) => void;
  /** Presses the mouse on something. */
  point: (target: Box) => Promise<void>;
  /** Makes the window this wide. */
  resize: (width: number) => Promise<void>;
  /** Runs what a person does and lets the page follow. */
  after: (deed: () => unknown) => Promise<void>;
  leave: () => void;
}

/** An empty page in place of the browser's, until the test ends. */
export function blankPage(): BlankPage {
  const heard = new Map<string, Set<(event: unknown) => void>>();
  const on = (kind: string, listener: (event: unknown) => void) => void (heard.get(kind) ?? heard.set(kind, new Set()).get(kind)!).add(listener);
  const off = (kind: string, listener: (event: unknown) => void) => void heard.get(kind)?.delete(listener);
  const document: Record<string, unknown> = { nodeType: 9, addEventListener: () => undefined, removeEventListener: () => undefined };
  const body = new Box(document, "body");
  Object.assign(document, {
    body,
    documentElement: body,
    activeElement: body,
    tell: (kind: string, event: object) => {
      for (const listener of [...(heard.get(kind) ?? [])]) listener(event);
    },
    createElement: (name: string) => new Box(document, name),
    createElementNS: (_: string, name: string) => new Box(document, name),
    createTextNode: (text: string) => new Words(text),
    querySelector: (selector: string) => body.querySelector(selector),
  });
  const window = {
    document,
    Element: Box,
    HTMLElement: Box,
    HTMLIFrameElement: class {},
    location: { origin: "http://app.otterflo.localhost", pathname: "/" },
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
    addEventListener: on,
    removeEventListener: off,
  };
  document.defaultView = window;
  vi.stubGlobal("window", window);
  vi.stubGlobal("self", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("Element", Box);
  vi.stubGlobal("HTMLElement", Box);
  // On the Mac: ⌘ is the key of every shortcut here.
  vi.stubGlobal("navigator", { platform: "MacIntel", userAgent: "Macintosh" });
  let left = false;
  // What one test began to wait for doesn't go on in the next.
  vi.stubGlobal("requestAnimationFrame", (frame: () => void) => setTimeout(() => !left && frame()));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = new Box(document, "div");
  body.appendChild(container);
  const root = createRoot(container as unknown as HTMLElement);

  const send = (kind: string, key: string, mods: Partial<KeyboardEvent>, taken: boolean) => {
    let took = taken;
    const event = {
      ...{ key, code: /^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, ...mods },
      target: document.activeElement,
      get defaultPrevented() {
        return took;
      },
      preventDefault: () => void (took = true),
    };
    act(() => {
      for (const listener of [...(heard.get(kind) ?? [])]) listener(event);
    });
    return took && !taken;
  };

  return {
    body,
    draw: (element) => act(async () => root.render(element)),
    press: (key, mods = { metaKey: true }, taken = false) => send("keydown", key, mods, taken),
    release: (key) => void send("keyup", key, {}, false),
    point: (target) => act(async () => (document.tell as FocusedPage["tell"])("pointerdown", { target })),
    resize: (width) =>
      act(async () => {
        vi.stubGlobal("innerWidth", width);
        for (const listener of [...(heard.get("resize") ?? [])]) listener({});
      }),
    after: (deed) => act(async () => void (await deed())),
    leave: () => {
      left = true;
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}
