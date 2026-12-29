import { describe, expect, it } from "vitest";
import { fitField, MAX_FIELD_HEIGHT, onWidthChange, type GrowingField, type WidthObserverClass } from "../auto-grow";

/*
 * The composer's field grows with its text and measures again when its width changes. It used to
 * measure only when its text changed: a chat column that mounted squeezed (its placeholder wrapping
 * a word a line) left an empty field stuck at its full height after a reload, or on going from Home
 * to a tab. These stand-ins play the textarea (its text wraps by width) and the browser's
 * ResizeObserver (the test reports each new size).
 */

/** A textarea whose text (or, empty, its placeholder) wraps at its width: 20px lines, 16px of padding. */
function field(value: string, placeholder = "Reply, or type @ to add a file"): GrowingField & { width: number; value: string } {
  const style = { height: "" };
  const self = {
    value,
    width: 548,
    style,
    get scrollHeight() {
      const shown = self.value || placeholder;
      const perLine = Math.max(1, Math.floor((self.width - 24) / 7));
      return Math.ceil(shown.length / perLine) * 20 + 16;
    },
  };
  return self;
}

/** A ResizeObserver the test drives: `resize(width)` reports the observed element's new size. */
function observers() {
  const live: Array<{ callback: (entries: ReadonlyArray<{ contentRect: { width: number } }>) => void; connected: boolean }> = [];
  const Observer: WidthObserverClass = class {
    readonly #entry: (typeof live)[number];
    constructor(callback: (entries: ReadonlyArray<{ contentRect: { width: number } }>) => void) {
      this.#entry = { callback, connected: false };
      live.push(this.#entry);
    }
    observe() {
      this.#entry.connected = true;
    }
    disconnect() {
      this.#entry.connected = false;
    }
  };
  const resize = (width: number) => {
    for (const each of live) if (each.connected) each.callback([{ contentRect: { width } }]);
  };
  return { Observer, resize, connected: () => live.filter((each) => each.connected).length };
}

describe("the composer's field", () => {
  it("is at its minimum height while empty, however its placeholder wraps", () => {
    const squeezed = field("");
    squeezed.width = 24;
    expect(squeezed.scrollHeight).toBeGreaterThan(MAX_FIELD_HEIGHT);
    fitField(squeezed);
    expect(squeezed.style.height).toBe("");
  });

  it("grows with its text, up to the height limit", () => {
    const one = field("Draft the launch email");
    fitField(one);
    expect(one.style.height).toBe("36px");
    const long = field("word ".repeat(400));
    fitField(long);
    expect(long.style.height).toBe(`${MAX_FIELD_HEIGHT}px`);
  });

  it("returns to its minimum height after its column widens, when it measured squeezed (a reload, Home → a tab)", () => {
    const { Observer, resize } = observers();
    const element = field("");
    // The old measure, in a column a few pixels wide: stuck at the full height.
    element.width = 24;
    element.style.height = `${Math.min(element.scrollHeight, MAX_FIELD_HEIGHT)}px`;
    expect(element.style.height).toBe(`${MAX_FIELD_HEIGHT}px`);
    onWidthChange({} as Element, () => fitField(element), Observer);
    element.width = 548;
    resize(548);
    expect(element.style.height).toBe("");
  });

  it("measures its text again at each new width: resized, swapped, another chat's tab", () => {
    const { Observer, resize } = observers();
    const element = field("Summarize this week's work in Coppervale and list what's waiting on Sam");
    let fits = 0;
    onWidthChange({} as Element, () => {
      fits += 1;
      fitField(element);
    }, Observer);
    element.width = 548;
    resize(548);
    expect(element.style.height).toBe("36px");
    element.width = 300;
    resize(300);
    expect(element.style.height).toBe("56px");
    // Its own height changing (the field growing) reports the same width: nothing to measure.
    resize(300);
    // Hidden (another chat's tab in view, the chat closed): its height waits until it shows again.
    resize(0);
    expect(fits).toBe(2);
    element.width = 548;
    resize(548);
    expect(element.style.height).toBe("36px");
    expect(fits).toBe(3);
  });

  it("stops watching when the composer goes, and does nothing where there is no ResizeObserver", () => {
    const { Observer, connected } = observers();
    const stop = onWidthChange({} as Element, () => undefined, Observer);
    expect(connected()).toBe(1);
    stop();
    expect(connected()).toBe(0);
    // Without one (server rendering, this test run): nothing to watch.
    expect(typeof globalThis.ResizeObserver).toBe("undefined");
    expect(() => onWidthChange({} as Element, () => undefined)()).not.toThrow();
  });
});
