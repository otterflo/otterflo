import { describe, expect, it } from "vitest";
import { holdStrayDrops } from "../stray-drops";

/** One drag over the page, or a drop on it, after everything else on it has answered. */
function letGo(type: "dragover" | "drop", { types = ["Files"], taken = false, target = null as unknown }: { types?: string[]; taken?: boolean; target?: unknown } = {}) {
  const heard = new Map<string, (event: DragEvent) => void>();
  holdStrayDrops({ addEventListener: (name: string, listener: unknown) => void heard.set(name, listener as (event: DragEvent) => void) } as unknown as Window);
  const event = { defaultPrevented: taken, dataTransfer: { types, dropEffect: "copy" }, target, preventDefault: () => void (event.defaultPrevented = true) };
  heard.get(type)!(event as unknown as DragEvent);
  return { held: event.defaultPrevented, effect: event.dataTransfer.dropEffect };
}

describe("a file let go where nothing takes it", () => {
  it("does nothing, instead of opening in the app's place", () => {
    expect(letGo("dragover")).toEqual({ held: true, effect: "none" });
    expect(letGo("drop")).toEqual({ held: true, effect: "none" });
  });

  it("leaves alone what a folder or the message box took, text, and a field for files", () => {
    expect(letGo("dragover", { taken: true })).toEqual({ held: true, effect: "copy" });
    expect(letGo("drop", { types: ["text/plain"] })).toEqual({ held: false, effect: "copy" });
    expect(letGo("drop", { target: { matches: (selector: string) => selector === "input[type=file]" } })).toEqual({ held: false, effect: "copy" });
  });
});
