import { describe, expect, it } from "vitest";
import { FADE_MS, FLAT_MS, frameLoaderPhases, stepFrameLoaders, type FrameLoaders } from "../frame-loaders";

const T = 1_000_000;
const phases = (loaders: FrameLoaders) => Object.fromEntries(frameLoaderPhases(loaders));

describe("the frame loader beside an artboard's name", () => {
  it("works while the agent writes the artboard, lies flat, fades, then is gone", () => {
    let step = stepFrameLoaders(new Map(), new Set(["home0001"]), T);
    expect(phases(step.loaders)).toEqual({ home0001: "working" });
    expect(step.wakeAt).toBeNull();

    // The agent moved on to the next artboard.
    step = stepFrameLoaders(step.loaders, new Set(["trail001"]), T + 5_000);
    expect(phases(step.loaders)).toEqual({ trail001: "working", home0001: "flat" });
    expect(step.wakeAt).toBe(T + 5_000 + FLAT_MS);

    step = stepFrameLoaders(step.loaders, new Set(["trail001"]), T + 5_000 + FLAT_MS);
    expect(phases(step.loaders)).toEqual({ trail001: "working", home0001: "fading" });
    expect(step.wakeAt).toBe(T + 5_000 + FLAT_MS + FADE_MS);

    step = stepFrameLoaders(step.loaders, new Set(["trail001"]), T + 5_000 + FLAT_MS + FADE_MS);
    expect(phases(step.loaders)).toEqual({ trail001: "working" });
    expect(step.wakeAt).toBeNull();
  });

  it("works again when the agent comes back while it lies flat or fades", () => {
    let step = stepFrameLoaders(new Map(), new Set(["home0001"]), T);
    step = stepFrameLoaders(step.loaders, new Set(), T + 1_000);
    expect(phases(step.loaders)).toEqual({ home0001: "flat" });
    step = stepFrameLoaders(step.loaders, new Set(["home0001"]), T + 1_500);
    expect(phases(step.loaders)).toEqual({ home0001: "working" });

    step = stepFrameLoaders(step.loaders, new Set(), T + 2_000);
    step = stepFrameLoaders(step.loaders, new Set(), T + 2_000 + FLAT_MS);
    expect(phases(step.loaders)).toEqual({ home0001: "fading" });
    step = stepFrameLoaders(step.loaders, new Set(["home0001"]), T + 2_000 + FLAT_MS + 100);
    expect(phases(step.loaders)).toEqual({ home0001: "working" });
  });

  it("answers the same map when nothing changed, so the canvas doesn't draw again", () => {
    const first = stepFrameLoaders(new Map(), new Set(["home0001"]), T);
    expect(stepFrameLoaders(first.loaders, new Set(["home0001"]), T + 400).loaders).toBe(first.loaders);
    const flat = stepFrameLoaders(first.loaders, new Set(), T + 500);
    expect(stepFrameLoaders(flat.loaders, new Set(), T + 600).loaders).toBe(flat.loaders);
  });

  it("doesn't fade under reduced motion: it is gone after lying flat", () => {
    let step = stepFrameLoaders(new Map(), new Set(["home0001"]), T, { reducedMotion: true });
    step = stepFrameLoaders(step.loaders, new Set(), T + 1_000, { reducedMotion: true });
    expect(phases(step.loaders)).toEqual({ home0001: "flat" });
    step = stepFrameLoaders(step.loaders, new Set(), T + 1_000 + FLAT_MS, { reducedMotion: true });
    expect(phases(step.loaders)).toEqual({});
    expect(step.wakeAt).toBeNull();
  });
});
