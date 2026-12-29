import { type ComponentType, createElement, Suspense } from "react";
import { CatchBoundary, type ErrorComponentProps } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankPage, type BlankPage } from "@/features/chats/beside/__tests__/blank-page";
import { lazyPart } from "../lazy-part";

let page: BlankPage;
/** Opens the failed part again, as the frame does once there is a connection (shell/frame-parts.tsx). */
let openAgain: () => void = () => undefined;

function Failed({ reset }: ErrorComponentProps) {
  openAgain = reset;
  return createElement("p", null, "failed");
}
const draw = (Part: ComponentType<{ name: string }>) =>
  page.draw(createElement(CatchBoundary, { getResetKey: () => 0, errorComponent: Failed, children: createElement(Suspense, { fallback: createElement("p", null, "on its way") }, createElement(Part, { name: "New task" })) }));
const shown = () => page.body.querySelectorAll("p").map((each) => each.textContent);

/** Who waits for a connection, each for the next one only. */
let waiting: (() => void)[] = [];
const connect = () => waiting.splice(0).forEach((each) => each());

beforeEach(() => {
  page = blankPage();
  waiting = [];
  window.addEventListener = (kind: string, listener: unknown) => void (kind === "online" && waiting.push(listener as () => void));
  // React says each caught error in the console.
  vi.spyOn(console, "error").mockReturnValue(undefined);
});
afterEach(() => {
  page.leave();
  vi.restoreAllMocks();
});

describe("a part whose code is fetched when it first shows", () => {
  it("asks for its code again once there is a connection, and not before", async () => {
    let connected = false;
    const load = vi.fn(async () => {
      if (!connected) throw new TypeError("Failed to fetch dynamically imported module");
      return { default: ({ name }: { name: string }) => createElement("p", null, name) };
    });
    const Part = lazyPart(load);
    await draw(Part);
    await vi.waitFor(() => expect(shown()).toEqual(["failed"]));
    expect(load).toHaveBeenCalledTimes(1);

    // Opened again while nothing changed: it says so again, and doesn't go round in circles.
    openAgain();
    await vi.waitFor(() => expect(shown()).toEqual(["failed"]));
    expect(load).toHaveBeenCalledTimes(1);

    connected = true;
    connect();
    openAgain();
    await vi.waitFor(() => expect(shown()).toEqual(["New task"]));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("asks once for code that came", async () => {
    const load = vi.fn(async () => ({ default: ({ name }: { name: string }) => createElement("p", null, name) }));
    const Part = lazyPart(load);
    await draw(Part);
    await vi.waitFor(() => expect(shown()).toEqual(["New task"]));
    connect();
    await draw(Part);
    expect(shown()).toEqual(["New task"]);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
