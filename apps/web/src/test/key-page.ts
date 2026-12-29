import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";

/*
 * As much of a page as React needs to draw on it, where a key travels from the field it is pressed in up to
 * the page. For the keys of a page: which button hears one, and which doesn't. Nothing is laid out, and a
 * click or a letter does nothing here.
 */

const none = () => undefined;
type Listener = (event: unknown) => void;

class Heard {
  private listeners: [kind: string, listener: Listener][] = [];
  readonly addEventListener = (kind: string, listener: Listener) => void this.listeners.push([kind, listener]);
  readonly removeEventListener = (kind: string, listener: Listener) => void (this.listeners = this.listeners.filter((each) => each[0] !== kind || each[1] !== listener));
  tell(kind: string, event: unknown) {
    for (const [each, listener] of [...this.listeners]) if (each === kind) listener(event);
  }
}

class KeyBox extends Heard {
  readonly nodeType = 1;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly style = { setProperty: none, removeProperty: none };
  readonly attributes = new Map<string, string>();
  childNodes: (KeyBox | KeyWords)[] = [];
  parentNode: KeyBox | null = null;
  value = "";
  type = "";
  disabled = false;

  constructor(
    readonly ownerDocument: object,
    readonly localName: string,
  ) {
    super();
  }

  get tagName() {
    return this.localName.toUpperCase();
  }
  get nodeName() {
    return this.tagName;
  }
  get isConnected(): boolean {
    return this.parentNode ? this.parentNode.isConnected : (this.ownerDocument as { body: unknown }).body === this;
  }
  set textContent(words: string) {
    this.childNodes = words ? [new KeyWords(words)] : [];
  }
  setAttribute(name: string, value: unknown) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  appendChild(child: KeyBox | KeyWords) {
    return this.insertBefore(child, null);
  }
  insertBefore(child: KeyBox | KeyWords, next: KeyBox | KeyWords | null) {
    child.parentNode?.removeChild(child);
    this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child: KeyBox | KeyWords) {
    this.childNodes = this.childNodes.filter((each) => each !== child);
    child.parentNode = null;
    return child;
  }
  contains(other: unknown): boolean {
    return other === this || this.childNodes.some((each) => each instanceof KeyBox && each.contains(other));
  }
  /** One attribute with or without a value, `:disabled`, and several of those with commas. */
  matches(selector: string): boolean {
    return selector.split(",").some((each) => {
      const found = [...each.trim().matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)];
      if (each.trim() === ":disabled") return this.disabled;
      return found.length > 0 && found.every(([, name, value]) => (value === undefined ? this.attributes.has(name!) : this.getAttribute(name!) === value));
    });
  }
  closest(selector: string): KeyBox | null {
    return this.matches(selector) ? this : (this.parentNode?.closest(selector) ?? null);
  }
  querySelector(selector: string): KeyBox | null {
    for (const each of this.childNodes) {
      if (!(each instanceof KeyBox)) continue;
      const found = each.matches(selector) ? each : each.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
}

class KeyWords {
  readonly nodeType = 3;
  parentNode: KeyBox | null = null;
  constructor(public nodeValue: string) {}
}

class Key {
  defaultPrevented = false;
  private stopped = false;
  constructor(readonly init: { key: string; code: string; metaKey: boolean; shiftKey: boolean; ctrlKey: boolean; altKey: boolean; target: unknown }) {
    Object.assign(this, init);
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {
    this.stopped = true;
  }
  get goesOn() {
    return !this.stopped;
  }
}

const CODES: Record<string, string> = { enter: "Enter", escape: "Escape", backspace: "Backspace" };

/** Puts `page` on a Mac's screen. Call `leave` after the test. */
export async function keyPage(page: ReactNode) {
  const document = Object.assign(new Heard(), { nodeType: 9, activeElement: null as KeyBox | null });
  const make = (name: string) => new KeyBox(document, name);
  const body = make("body");
  const holder = make("div");
  Object.assign(document, {
    body,
    documentElement: make("html"),
    createElement: make,
    createTextNode: (words: string) => new KeyWords(words),
    querySelector: (selector: string) => body.querySelector(selector),
  });
  body.appendChild(holder);
  document.activeElement = body;
  const window = { document, HTMLIFrameElement: class {}, addEventListener: none, removeEventListener: none };
  Object.assign(document, { defaultView: window });
  const stubs: Record<string, unknown> = { window, document, Element: KeyBox, HTMLElement: KeyBox, KeyboardEvent: Key, navigator: { platform: "MacIntel" }, IS_REACT_ACT_ENVIRONMENT: true };
  for (const [name, value] of Object.entries(stubs)) vi.stubGlobal(name, value);

  const root = createRoot(holder as unknown as HTMLElement);
  await act(async () => root.render(page));
  const find = (id: string) => {
    const found = body.querySelector(`[id="${id}"]`);
    if (!found) throw new Error(`Nothing on this page has the id "${id}"`);
    return found;
  };
  return {
    find,
    /** The cursor goes to the field with this id, or away from all of them. */
    async focus(id: string | null) {
      await act(async () => {
        document.activeElement = id === null ? body : find(id);
        document.tell("focusin", { target: document.activeElement });
      });
    },
    /** Presses `mod+shift+c` where the cursor is; answers whether anything took it. */
    async press(keys: string): Promise<boolean> {
      const parts = keys.split("+");
      const key = parts.at(-1)!;
      const target = document.activeElement ?? body;
      const event = new Key({
        key: CODES[key] ?? key,
        code: CODES[key] ?? `Key${key.toUpperCase()}`,
        metaKey: parts.includes("mod"),
        shiftKey: parts.includes("shift"),
        ctrlKey: false,
        altKey: false,
        target,
      });
      await act(async () => {
        // React listens at `holder` itself, for the handlers in what it draws. Nobody presses those here.
        for (let at: KeyBox | null = target; at && at !== holder && event.goesOn; at = at.parentNode) at.tell("keydown", event);
        if (event.goesOn) document.tell("keydown", event);
      });
      return event.defaultPrevented;
    },
    leave() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}
