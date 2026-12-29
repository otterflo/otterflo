import { describe, expect, it } from "vitest";
import { contrastMode } from "../contrast-mode";

const system = (...on: string[]) => (query: string) => on.includes(query);

describe("contrastMode", () => {
  it("leaves light and dark to the person while the system has no contrast theme", () => {
    expect(contrastMode(system())).toBeUndefined();
    expect(contrastMode(system("(prefers-color-scheme: dark)"))).toBeUndefined();
  });

  it("follows the system's contrast theme", () => {
    expect(contrastMode(system("(forced-colors: active)"))).toBe("light");
    expect(contrastMode(system("(forced-colors: active)", "(prefers-color-scheme: dark)"))).toBe("dark");
  });
});
