/*
 * A document small enough for a test without a browser: React's static markup as elements that answer
 * the few questions a key handler asks (what holds what, what comes first, what a selector finds), and
 * remember what was focused and clicked. Selectors are one element's own: a tag, attributes, `:is()`
 * and `:not()`, several with commas.
 */

const VOID = new Set(["area", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'" };
const plain = (text: string) => text.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity]!);

export class SmallElement {
  parent: SmallElement | null = null;
  children: (SmallElement | string)[] = [];
  focused = 0;
  clicked = 0;
  constructor(
    readonly tag: string,
    readonly attributes: ReadonlyMap<string, string>,
  ) {}

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  get textContent(): string {
    return this.children.map((child) => (typeof child === "string" ? child : child.textContent)).join("");
  }
  /** Everything in it, in the order it is read. */
  get inside(): SmallElement[] {
    return this.children.flatMap((child) => (typeof child === "string" ? [] : [child, ...child.inside]));
  }
  contains(other: SmallElement | null): boolean {
    for (let at = other; at; at = at.parent) if (at === this) return true;
    return false;
  }
  closest(selector: string): SmallElement | null {
    for (let at: SmallElement | null = this; at; at = at.parent) if (at.matches(selector)) return at;
    return null;
  }
  matches(selector: string): boolean {
    return matchesAny(this, selector);
  }
  querySelectorAll(selector: string): SmallElement[] {
    return this.inside.filter((each) => each.matches(selector));
  }
  querySelector(selector: string): SmallElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  /** Only whether `other` comes before this one (2) or after it (4), as a browser says it. */
  compareDocumentPosition(other: SmallElement): number {
    if (other === this) return 0;
    let top: SmallElement = this;
    while (top.parent) top = top.parent;
    const all = [top, ...top.inside];
    return all.indexOf(other) < all.indexOf(this) ? 2 : 4;
  }
  focus() {
    this.focused += 1;
  }
  click() {
    this.clicked += 1;
  }
}

/** Splits at commas that aren't in brackets. */
function parts(selector: string): string[] {
  const found: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at < selector.length; at += 1) {
    if (selector[at] === "(" || selector[at] === "[") depth += 1;
    else if (selector[at] === ")" || selector[at] === "]") depth -= 1;
    else if (selector[at] === "," && depth === 0) {
      found.push(selector.slice(from, at));
      from = at + 1;
    }
  }
  return [...found, selector.slice(from)].map((part) => part.trim());
}

function matchesAny(element: SmallElement, selector: string): boolean {
  return parts(selector).some((part) => {
    let rest = part;
    while (rest) {
      const tag = /^[a-z][a-z0-9]*/.exec(rest);
      const attribute = /^\[([a-z-]+)(?:="?([^\]"]*)"?)?\]/.exec(rest);
      const group = /^:(is|not)\(((?:[^()]|\([^()]*\))*)\)/.exec(rest);
      if (tag) {
        if (element.tag !== tag[0]) return false;
      } else if (attribute) {
        const value = element.getAttribute(attribute[1]!);
        if (value === null || (attribute[2] !== undefined && value !== attribute[2])) return false;
      } else if (group) {
        if (matchesAny(element, group[2]!) !== (group[1] === "is")) return false;
      } else throw new Error(`This small document can't read the selector "${part}"`);
      rest = rest.slice((tag ?? attribute ?? group)![0].length);
    }
    return true;
  });
}

/** The elements of React's static markup, in one that holds them all. */
export function smallDom(markup: string): SmallElement {
  const top = new SmallElement("body", new Map());
  let at = top;
  for (const [, closing, name, attributes, text] of markup.matchAll(/<(\/)?([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/g)) {
    if (text !== undefined) at.children.push(plain(text));
    else if (closing) at = at.parent ?? top;
    else {
      const element = new SmallElement(name!.toLowerCase(), new Map([...attributes!.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)].map(([, key, value]) => [key!, plain(value ?? "")])));
      element.parent = at;
      at.children.push(element);
      if (!VOID.has(element.tag)) at = element;
    }
  }
  return top;
}

/** What a handler gets when `key` is pressed on `target` and reaches `currentTarget`. */
export function keyOn(currentTarget: SmallElement, target: SmallElement, key: string, held: Partial<Record<"altKey" | "ctrlKey" | "metaKey" | "shiftKey", boolean>> = {}) {
  const event = {
    key,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...held,
    defaultPrevented: false,
    currentTarget,
    target,
    preventDefault: () => {
      event.defaultPrevented = true;
    },
  };
  return event;
}
