import type { PcbResult } from "@otterflo/pcb";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KindDesign, KindRunner } from "../registry";

/*
 * One open board: its files (with layout.json as this view last wrote it, until storage catches
 * up), the latest build from the design's sandbox (`runner.run("evaluate")`, never in the app's
 * origin), and the view's own undo history of layout.json.
 */

/** The files a build reads. */
export const PCB_FILES = ["circuit.js", "layout.json", "params.json"] as const;

const LAYOUT = "layout.json";

export interface PcbSession {
  /** The latest build, kept while the next one runs. Null before the first. */
  result: PcbResult | null;
  /** A build is running. */
  building: boolean;
  files: Record<string, string>;
  layoutText: string;
  /** Writes layout.json (null does nothing: the edit didn't apply). Undoable unless `undoable: false`. */
  commitLayout(next: string | null, options?: { undoable?: boolean }): Promise<void>;
  undo(): void;
  redo(): void;
  canUndo: boolean;
  canRedo: boolean;
  /** The last write that failed, for a notice. */
  writeError: string | null;
}

export function usePcb(design: KindDesign, runner: KindRunner, write: (file: string, text: string) => Promise<void>): PcbSession {
  // What this view wrote, shown until the design's files move on from what they held then.
  const [override, setOverride] = useState<{ text: string; base: string } | null>(null);
  const history = useRef<{ past: string[]; future: string[] }>({ past: [], future: [] });
  const [, bump] = useState(0);
  const [writeError, setWriteError] = useState<string | null>(null);
  const stored = design.files[LAYOUT]?.text ?? "";
  const layoutText = override?.text ?? stored;

  // The files have our text now, or someone else's newer one: either way, show them.
  useEffect(() => {
    if (override && stored !== override.base) setOverride(null);
  }, [stored, override]);

  const files = useMemo(() => {
    const out: Record<string, string> = {};
    for (const name of PCB_FILES) {
      const file = design.files[name];
      if (file && (file.nodeId || file.text)) out[name] = file.text;
    }
    out[LAYOUT] = layoutText;
    if (!design.files["circuit.js"]) delete out["circuit.js"];
    return out;
  }, [design.files, layoutText]);

  const { result, building } = useBuild(runner, files);

  const latest = useRef({ layoutText, write, stored });
  latest.current = { layoutText, write, stored };

  const save = useCallback(async (text: string) => {
    setOverride({ text, base: latest.current.stored });
    setWriteError(null);
    try {
      await latest.current.write(LAYOUT, text);
    } catch (e) {
      setOverride(null);
      setWriteError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const commitLayout = useCallback(
    async (next: string | null, options: { undoable?: boolean } = {}) => {
      const before = latest.current.layoutText;
      if (next === null || next === before) return;
      if (options.undoable !== false) {
        history.current = { past: [...history.current.past.slice(-49), before], future: [] };
        bump((n) => n + 1);
      }
      await save(next);
    },
    [save],
  );

  const undo = useCallback(() => {
    const { past, future } = history.current;
    if (!past.length) return;
    history.current = { past: past.slice(0, -1), future: [latest.current.layoutText, ...future] };
    bump((n) => n + 1);
    void save(past[past.length - 1]!);
  }, [save]);

  const redo = useCallback(() => {
    const { past, future } = history.current;
    if (!future.length) return;
    history.current = { past: [...past, latest.current.layoutText], future: future.slice(1) };
    bump((n) => n + 1);
    void save(future[0]!);
  }, [save]);

  return {
    result,
    building,
    files,
    layoutText,
    commitLayout,
    undo,
    redo,
    canUndo: history.current.past.length > 0,
    canRedo: history.current.future.length > 0,
    writeError,
  };
}

/** Builds whenever the files change: right away the first time, then after a short pause, latest wins. */
function useBuild(runner: KindRunner, files: Record<string, string>): { result: PcbResult | null; building: boolean } {
  const [result, setResult] = useState<PcbResult | null>(null);
  const [building, setBuilding] = useState(true);
  const seq = useRef(0);
  const hasResult = useRef(false);
  const key = useMemo(() => JSON.stringify(files), [files]);

  useEffect(() => {
    const id = ++seq.current;
    setBuilding(true);
    const parsed = JSON.parse(key) as Record<string, string>;
    const timer = setTimeout(
      () => {
        runner
          .run<PcbResult>("evaluate", { files: parsed })
          .then((r) => {
            if (id !== seq.current) return;
            hasResult.current = true;
            setResult(r);
            setBuilding(false);
          })
          .catch((e: unknown) => {
            if (id !== seq.current) return;
            hasResult.current = true;
            setResult({ ok: false, error: { file: "circuit.js", message: e instanceof Error ? e.message : String(e) }, logs: [] });
            setBuilding(false);
          });
      },
      hasResult.current ? 120 : 0,
    );
    return () => clearTimeout(timer);
  }, [runner, key]);

  return { result, building };
}
