import { afterEach, describe, expect, it } from "vitest";
import { removeRetiredKeys } from "../local-storage";

describe("what a device keeps from features that are gone", () => {
  afterEach(() => void Reflect.deleteProperty(globalThis, "localStorage"));

  it("removes the saved color theme and nothing else", () => {
    const saved = new Map([
      ["otterflo.colorTheme", '"kelp"'],
      ["otterflo.shell.side-panel-width", "270"],
      ["theme", "dark"],
    ]);
    globalThis.localStorage = { removeItem: (key: string) => void saved.delete(key) } as Storage;
    removeRetiredKeys();
    removeRetiredKeys();
    expect([...saved]).toEqual([
      ["otterflo.shell.side-panel-width", "270"],
      ["theme", "dark"],
    ]);
  });

  it("starts the app all the same when the browser keeps nothing", () => {
    globalThis.localStorage = {
      removeItem: () => {
        throw new Error("denied");
      },
    } as unknown as Storage;
    expect(removeRetiredKeys).not.toThrow();
    Reflect.deleteProperty(globalThis, "localStorage");
    expect(removeRetiredKeys).not.toThrow();
  });
});
