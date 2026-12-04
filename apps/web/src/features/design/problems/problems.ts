/*
 * What reads as broken in a design (contracts/design.md, "Fix with agent"): a design.json that
 * won't read, and an artboard whose size left its preset or whose HTML the cleanup had to strip. The API
 * reads the same before it starts a fix. Plain TypeScript.
 */
import { PRESETS, type ParsedArtboard } from "@otterflo/design";

/** Why design.json's text won't read, or null: it must be one JSON object (an empty file is fine). */
export function manifestProblem(text: string | null | undefined): string | null {
  if (!text?.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return "design.json won't read: it isn't valid JSON, so the design shows as if it had none.";
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return "design.json won't read: it must hold one JSON object, so the design shows as if it had none.";
  }
  return null;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * What fails on one artboard, or null: a size its preset no longer has, and parts the cleanup took
 * out of its file (`removed`, from sanitizing what is stored). Colors and fonts outside the brand
 * kit aren't a problem here: the canvas never marks them (the founder, 2026-12-04: people judge a
 * design themselves and ask an agent when they want it changed). Agents still see the kit's
 * warnings through the design tools.
 */
export function artboardProblem(tree: ParsedArtboard, removed: number): string | null {
  const parts: string[] = [];
  const preset = tree.preset && Object.hasOwn(PRESETS, tree.preset) ? PRESETS[tree.preset] : undefined;
  if (preset && (tree.width !== preset.width || (tree.height !== null && tree.height !== preset.height))) parts.push(`not ${preset.name} size`);
  if (removed > 0) parts.push(`the cleanup took out ${plural(removed, "part", "parts")}`);
  if (!parts.length) return null;
  return `${tree.name ?? "This artboard"} doesn't pass its checks: ${parts.join(", ")}.`;
}
