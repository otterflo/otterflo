import type { SmallElement } from "./small-dom";

/*
 * Events for a test without a browser. React's static markup leaves handlers out; with React's own `jsx`
 * wrapped by `numbered`, each element that has some says so in the markup, and `send` takes an event from an
 * element of a `smallDom` up through what holds it, as a browser does. A component's handlers count for the
 * element it passes its props on to.
 *
 *   vi.mock("react/jsx-runtime", async (original) => (await import("@/test/handlers")).numbered(await original()));
 *   vi.mock("react/jsx-dev-runtime", async (original) => (await import("@/test/handlers")).numbered(await original()));
 */

type Props = Record<string, unknown>;
type Make = (type: unknown, props: Props, ...rest: unknown[]) => unknown;
const drawn: Props[] = [];

/** React's JSX runtime, with a number on everything that has a handler. */
export function numbered(runtime: Record<string, unknown>): Record<string, unknown> {
  const keep = (make: Make): Make => (type, props, ...rest) => {
    const handles = Object.entries(props).some(([name, value]) => name.startsWith("on") && typeof value === "function");
    return make(type, handles ? { ...props, "data-handlers": String(drawn.push(props) - 1) } : props, ...rest);
  };
  return Object.fromEntries(Object.entries(runtime).map(([name, value]) => [name, /^jsx/.test(name) && typeof value === "function" ? keep(value as Make) : value]));
}

/** Sends an event (`"onDrop"`) from `target` up to the top, until something stops it. */
export function send<More extends object>(target: SmallElement, name: string, more: More) {
  let stopped = false;
  const event = {
    ...more,
    target,
    currentTarget: target,
    defaultPrevented: false,
    preventDefault: () => {
      event.defaultPrevented = true;
    },
    stopPropagation: () => {
      stopped = true;
    },
  };
  for (let at: SmallElement | null = target; at && !stopped; at = at.parent) {
    const number = at.getAttribute("data-handlers");
    const handler = number === null ? undefined : drawn[Number(number)]?.[name];
    event.currentTarget = at;
    if (typeof handler === "function") handler(event);
  }
  return event;
}
