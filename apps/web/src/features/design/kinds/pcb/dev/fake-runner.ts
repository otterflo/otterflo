import { build, serializeLayout, type LayoutTrack, type LayoutVia, type Point } from "@otterflo/pcb";
import { ops } from "@otterflo/pcb/runtime";
import type { KindRunner } from "../../registry";

/*
 * Development only: a runner for the gallery that calls @otterflo/pcb's runtime in this page,
 * on our own sample files. The app never does this with a person's files: their builds run in
 * the design's sandbox. Until the autorouter lands, `route` falls back to a stand-in that draws
 * each missing connection as an L of track, so the gallery can show a routed board.
 */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Files = Record<string, string>;

/**
 * The gallery's stand-in router: each missing connection as an L, across on the top layer and up
 * or down on the bottom one, with a via at the corner (and at an end on a top-only pad). Not DRC
 * clean: it only shows what a routed board looks like until the autorouter is wired.
 */
export function standInRoute(files: Files) {
  const started = Date.now();
  const built = build(files);
  const tracks: LayoutTrack[] = [...built.layout.tracks];
  const vias: LayoutVia[] = [...built.layout.vias];
  const padAt = (p: Point) => built.board.pads.find((pad) => Math.abs(pad.x - p[0]) < 1e-6 && Math.abs(pad.y - p[1]) < 1e-6);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  for (const line of built.board.ratsnest) {
    const [from, to] = Math.abs(line.from[0] - line.to[0]) >= Math.abs(line.from[1] - line.to[1]) ? [line.from, line.to] : [line.to, line.from];
    const corner: Point = [r(to[0]), r(from[1])];
    const straight = Math.abs(corner[1] - to[1]) < 1e-6;
    tracks.push({ net: line.net, layer: "top", points: [from, corner] });
    if (straight) continue;
    vias.push({ net: line.net, x: corner[0], y: corner[1] });
    tracks.push({ net: line.net, layer: "bottom", points: [corner, to] });
    const end = padAt(to);
    if (end && !end.layers.includes("bottom")) vias.push({ net: line.net, x: r(to[0]), y: r(to[1]) });
  }
  const layout = { ...built.layout, tracks, vias };
  return { layout, text: serializeLayout(layout), routed: built.board.ratsnest.length, failed: [], ms: Date.now() - started, timedOut: false };
}

export function fakeRunner(options: { routeDelay?: number; never?: boolean } = {}): KindRunner {
  return {
    async run<T>(op: string, input: unknown): Promise<T> {
      if (options.never) return new Promise<T>(() => {});
      const ctx = { log: () => {}, assets: {} };
      if (op === "evaluate") return ops.evaluate(input as Parameters<typeof ops.evaluate>[0], ctx) as T;
      if (op === "route") {
        const delay = options.routeDelay ?? 900;
        await sleep(delay);
        try {
          return ops.route(input as Parameters<typeof ops.route>[0], ctx) as T;
        } catch (e) {
          if (!(e instanceof Error && /not wired/.test(e.message))) throw e;
          const routed = standInRoute((input as { files: Files }).files);
          return { ...routed, ms: routed.ms + delay } as T;
        }
      }
      if (op === "export") return ops.export(input as Parameters<typeof ops.export>[0], ctx) as T;
      throw new Error(`Unknown op "${op}"`);
    },
  };
}
