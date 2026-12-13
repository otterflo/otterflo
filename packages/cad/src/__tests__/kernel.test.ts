import { describe, expect, it } from "vitest";
import { isKernelFailure, loadKernel, resetKernel } from "../kernel.js";
import { evaluate } from "../runtime.js";

describe("the kernel", () => {
  it("loads once and is shared", async () => {
    expect(await loadKernel()).toBe(await loadKernel());
  });

  it("knows the errors that leave it unusable", () => {
    expect(isKernelFailure(new Error("Aborted(OOM). Build with -sASSERTIONS for more info."))).toBe(true);
    expect(isKernelFailure(new Error("memory access out of bounds"))).toBe(true);
    expect(isKernelFailure(new Error("box: size must be more than 0, got -1."))).toBe(false);
  });

  it("loads a fresh one after a reset, and builds with it", async () => {
    const before = await loadKernel();
    resetKernel();
    const after = await loadKernel();
    expect(after).not.toBe(before);
    const result = await evaluate({ files: { "model.js": "export default ({ cad }) => cad.box({ size: 2 });\n" } });
    expect(result.ok).toBe(true);
  });
});
