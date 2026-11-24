import type { StepView } from "./run-state";
import type { HiddenKind } from "./run-types";

/*
 * The words and groups for the hidden parts of a shared chat (W28; contracts/chat-sharing.md,
 * "Hidden parts"). A part is hidden because its run used a folder the reader can't open, or
 * queried a data source as an audience more open than theirs. The reader learns which folders and
 * data sources, never what was in them. Plain data, so the rules are tested without a browser.
 */

/** A folder or a data source, by name, as a hidden part names it. */
export interface HiddenPlace {
  name: string;
  kind: HiddenKind;
}

/** The places of a hidden part: its folders, then its data sources, each once. */
export function hiddenPlaces(folders: readonly string[] | null | undefined, dataSources?: readonly string[] | null): HiddenPlace[] {
  const places: HiddenPlace[] = [];
  const seen = new Set<string>();
  const add = (name: string, kind: HiddenKind) => {
    const key = `${kind}:${name}`;
    if (!name.trim() || seen.has(key)) return;
    seen.add(key);
    places.push({ name, kind });
  };
  for (const name of folders ?? []) add(name, "folder");
  for (const name of dataSources ?? []) add(name, "dataSource");
  return places;
}

/**
 * Why a part is hidden, around the chips that name its places: "It used [Customer data] which you
 * can't open", "It read [Larkspur] with more access than yours", or for both kinds "It used
 * [Customer data] and [Larkspur], which you can't see in full". No places: "It used a folder you
 * can't open" (a part stored before sharing, with nothing on record).
 */
export function hiddenReason(places: readonly HiddenPlace[]): { lead: string; tail: string } {
  const folders = places.some((place) => place.kind === "folder");
  const dataSources = places.some((place) => place.kind === "dataSource");
  if (folders && dataSources) return { lead: "It used", tail: ", which you can't see in full" };
  if (dataSources) return { lead: "It read", tail: "with more access than yours" };
  if (folders) return { lead: "It used", tail: "which you can't open" };
  return { lead: "It used a folder you can't open", tail: "" };
}

/**
 * "A step in", "2 steps in", before the place's chip. Steps Otterflo couldn't place have no place
 * to name (they count as every folder only to fail closed): "A step Otterflo couldn't place".
 */
export function hiddenStepsLead(count: number, place?: Pick<HiddenPlace, "kind">): string {
  if (place?.kind === "unplaced") return count === 1 ? "A step Otterflo couldn't place" : `${count} steps Otterflo couldn't place`;
  return count === 1 ? "A step in" : `${count} steps in`;
}

export type StepRow =
  | { type: "step"; key: string; step: StepView }
  /** Hidden steps in a row that used the same place and stand the same way, drawn as one line. */
  | { type: "hidden"; key: string; steps: StepView[]; place: HiddenPlace; status: StepView["status"]; waiting: boolean };

/**
 * A list of steps as rows: visible steps one by one, and runs of hidden steps that used the same
 * place and are in the same state folded into "2 steps in Customer data" (or "2 steps Otterflo
 * couldn't place"). A hidden step that waits for an approval (`waitingFor` says which) stays a row
 * of its own.
 */
export function stepRows(steps: readonly StepView[], waitingFor: (step: StepView) => boolean = () => false): StepRow[] {
  const rows: StepRow[] = [];
  for (const step of steps) {
    if (step.hidden === undefined) {
      rows.push({ type: "step", key: step.stepId, step });
      continue;
    }
    const place: HiddenPlace = { name: step.hidden, kind: step.hiddenKind ?? "folder" };
    const waiting = waitingFor(step);
    const last = rows[rows.length - 1];
    if (
      last?.type === "hidden" &&
      !waiting &&
      !last.waiting &&
      last.status === step.status &&
      last.place.name === place.name &&
      last.place.kind === place.kind
    ) {
      last.steps.push(step);
      continue;
    }
    rows.push({ type: "hidden", key: step.stepId, steps: [step], place, status: step.status, waiting });
  }
  return rows;
}

/** "Finished in 2 min", "Failed after 1 min", "Stopped": how a hidden run's end reads. */
export function hiddenEndLead(status: "finished" | "failed" | "stopped", duration: string | null): string {
  if (status === "failed") return duration ? `Failed after ${duration}` : "Failed";
  if (status === "stopped") return duration ? `Stopped after ${duration}` : "Stopped";
  return duration ? `Finished in ${duration}` : "Finished";
}

/** A hidden part's places as plain text, folders then data sources: "Customer data, Larkspur"; "" for none. */
export function hiddenNames(folders: readonly string[] | null | undefined, dataSources?: readonly string[] | null): string {
  return hiddenPlaces(folders, dataSources)
    .map((place) => place.name)
    .join(", ");
}
