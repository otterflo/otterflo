import type { Board, Layout, RouteResult } from "../types.js";
import { DEFAULT_TIMEOUT_MS, Router, type RouteOptions } from "./router.js";

/*
 * The autorouter's entry point (README.md beside this file says how it works). Takes a compiled
 * board and its layout.json, returns the layout with new tracks and vias appended: existing tracks,
 * vias and everything else in the layout are left exactly as they were.
 */

export type { RouteOptions } from "./router.js";
export { DEFAULT_TIMEOUT_MS } from "./router.js";

export function route(board: Board, layout: Layout, options: RouteOptions = {}): RouteResult {
  const start = Date.now();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const router = new Router(board, options, start + Math.max(0, timeoutMs));
  router.run(options.onProgress);
  return router.result(layout, Date.now() - start);
}
