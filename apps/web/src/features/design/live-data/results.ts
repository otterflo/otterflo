/*
 * The data endpoint's answers, as the canvas, the inspector and the bar read them.
 */
import type { Binding, BindingResult } from "@otterflo/design";
import { boundElements } from "./bound-html";

export interface DataResponse {
  results: BindingResult[];
  /** For each binding, the source's audiences with their member counts and access (./audiences.ts reads it). */
  audiences: unknown;
}

/** What changes a binding's answer: a new source or query asks again. */
export function bindingsSignature(bindings: Record<string, Binding>): string {
  return JSON.stringify(
    Object.keys(bindings)
      .sort()
      .map((id) => [id, bindings[id]!.source, bindings[id]!.sql]),
  );
}

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Results by binding id, newer answers over older ones (a refresh of one binding keeps the rest). */
export function mergeResults(previous: DataResponse | undefined, next: DataResponse): DataResponse {
  if (!previous) return next;
  const byId = new Map(previous.results.map((result) => [result.id, result]));
  for (const result of next.results) byId.set(result.id, result);
  const audiences = isMap(previous.audiences) && isMap(next.audiences) ? { ...previous.audiences, ...next.audiences } : (next.audiences ?? previous.audiences);
  return { results: [...byId.values()], audiences };
}

/** The Live dot (W108): green while values show, indigo when they're masked, grey otherwise. */
export type LiveState = { tone: "live" | "masked" | "muted" | "error"; label: string };

export function liveState(result: BindingResult | undefined, loading: boolean): LiveState {
  if (!result) return loading ? { tone: "muted", label: "Loading" } : { tone: "muted", label: "Not run yet" };
  switch (result.status) {
    case "ok":
      return { tone: "live", label: "Live" };
    case "masked":
      return { tone: "masked", label: "Live, masked" };
    case "hidden":
      return { tone: "muted", label: "Hidden for you" };
    default:
      return { tone: "error", label: "Failed" };
  }
}

/** Bound layers across the design whose binding the manifest has: the bar's "N live layers". */
export function liveLayers(artboards: readonly { id: string; html: string }[], bindings: Record<string, Binding>): { artboard: string; oid: string | null; bind: string }[] {
  return artboards.flatMap((artboard) =>
    boundElements(artboard.html)
      .filter((element) => Boolean(bindings[element.bind]))
      .map((element) => ({ artboard: artboard.id, oid: element.oid, bind: element.bind })),
  );
}
