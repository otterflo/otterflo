import { describe, expect, it } from "vitest";
import { build } from "../../evaluate.js";
import { serializeLayout } from "../../layout.js";
import { samples } from "../../samples.js";
import { route } from "../index.js";
import { cells, dense, lshape, qfn } from "./boards.js";

/*
 * The router's benchmark: routes each board three times and prints a table of route times,
 * connections, vias and track length. Slow, so it runs only when asked:
 *   PCB_BENCH=1 pnpm --filter @otterflo/pcb exec vitest run src/route/__tests__/bench.test.ts
 */

const boards: [string, Record<string, string>][] = [
  ["blinker (9 parts, 32 × 22mm)", samples.blinker.files],
  ["sensor (21 parts, 50 × 36mm)", samples.sensor.files],
  ["dense (25 parts, 50 × 40mm)", dense],
  ["qfn (QFN-32 fan-out, 40 × 40mm)", qfn],
  ["lshape (concave, keepout)", lshape],
  ["cells 4 × 3 (84 parts, 100 × 80mm)", cells(4, 3)],
];

const length = (points: [number, number][]) => points.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1]), 0);

describe.skipIf(!process.env.PCB_BENCH)("router benchmark", () => {
  it("prints route times", () => {
    const rows: string[] = [];
    for (const [name, files] of boards) {
      const start = build(files);
      const times: number[] = [];
      let last = route(start.board, start.layout, { timeoutMs: 60_000 });
      times.push(last.ms);
      for (let i = 0; i < 2; i++) {
        last = route(start.board, start.layout, { timeoutMs: 60_000 });
        times.push(last.ms);
      }
      const after = build({ ...files, "layout.json": serializeLayout(last.layout) });
      const errors = after.checks.filter((c) => c.severity === "error").length;
      const tracks = last.layout.tracks.slice(start.layout.tracks.length);
      times.sort((a, b) => a - b);
      rows.push(
        [
          name.padEnd(36),
          `${times[1]}ms`.padStart(8),
          `${last.routed}/${last.routed + last.failed.length}`.padStart(8),
          String(last.layout.vias.length).padStart(5),
          `${tracks.reduce((s, t) => s + length(t.points), 0).toFixed(0)}mm`.padStart(8),
          String(errors).padStart(7),
        ].join(" "),
      );
      expect(errors).toBe(0);
    }
    const head = ["board".padEnd(36), "median".padStart(8), "routed".padStart(8), "vias".padStart(5), "length".padStart(8), "errors".padStart(7)].join(" ");
    process.stdout.write(`\n${head}\n${rows.join("\n")}\n\n`);
  });
});
