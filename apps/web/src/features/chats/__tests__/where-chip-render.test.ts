import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PlaceWhere } from "@/features/run-locations/choices";
import type { Place } from "@/features/run-locations/types";
import { WhereChip, type WhereChoice } from "../where-chip";

const places: Place[] = [
  { where: "cloud", kind: "cloud", name: "Otterflo cloud", state: "ready", billing: { model: "keys", compute: "otterflo" }, agents: ["otterflo"], reason: null },
  { where: "mac:12345678", kind: "mac", name: "Studio Mac", state: "asleep", billing: { model: "plan", compute: "own" }, agents: ["otterflo"], reason: null },
];

function renderChoice(value: PlaceWhere) {
  const where: WhereChoice = {
    options: [],
    value: "cloud",
    onChange: () => undefined,
    places: { choices: { places, order: places }, value, onChange: () => undefined, workspaceName: "Studio" },
  };
  return renderToStaticMarkup(createElement(WhereChip, { where }));
}

describe("the composer's location icon", () => {
  it("marks Automatic with the compact otter face", () => {
    const html = renderChoice("auto");
    expect(html).toContain('data-slot="otter-agent-icon"');
    expect(html).toContain('aria-label="Where: Automatic"');
  });

  it("keeps a specific computer's own icon, name and status", () => {
    const html = renderChoice("mac:12345678");
    expect(html).not.toContain('data-slot="otter-agent-icon"');
    expect(html).toContain('aria-label="Where: Studio Mac, waiting"');
  });
});
