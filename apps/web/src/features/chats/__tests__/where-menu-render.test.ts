import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PlaceWhere } from "@/features/run-locations/choices";
import type { Place } from "@/features/run-locations/types";
import type { WhereOption } from "@/features/runners/where";
import { type WhereChoice, WhereLine, whereShown, whereWords } from "../where-menu";

/* "Runs on" in the message box's plus menu: when it is there, and what it says of the place picked. */

const cloud: Place = { where: "cloud", kind: "cloud", name: "Otterflo cloud", state: "ready", billing: { model: "keys", compute: "otterflo" }, agents: ["otterflo"], reason: null };
const studio: Place = { where: "mac:12345678", kind: "mac", name: "Studio Mac", state: "asleep", billing: { model: "plan", compute: "own" }, agents: ["otterflo"], reason: null };

const choice = (value: PlaceWhere, places: Place[] = [cloud, studio]): WhereChoice => ({
  options: [],
  value: "cloud",
  onChange: () => undefined,
  places: { choices: { places, order: places }, value, onChange: () => undefined, workspaceName: "Studio" },
});
const drawn = (value: PlaceWhere) => renderToStaticMarkup(createElement(WhereLine, { shown: whereShown(choice(value))! }));

describe("the line that says where a message runs", () => {
  it("marks Automatic with the otter's face", () => {
    const html = drawn("auto");
    expect(html).toContain('data-slot="otter-face"');
    expect(html).toContain(">Runs on<");
    expect(html).toContain(">Automatic<");
    expect(whereWords(whereShown(choice("auto"))!)).toBe("Automatic");
  });

  it("keeps a specific computer's own icon, name and state", () => {
    const html = drawn("mac:12345678");
    expect(html).not.toContain('data-slot="otter-face"');
    expect(html).toContain(">Studio Mac<");
    // Asleep waits for nobody: quiet, never the color of what waits for the person.
    expect(html).toContain("bg-line-number");
    expect(whereWords(whereShown(choice("mac:12345678"))!)).toBe("Studio Mac, asleep");
  });

  it("says the state itself to who can't see the dot, which has one gray for several", () => {
    const words = (state: Place["state"]) => whereWords(whereShown(choice("mac:12345678", [cloud, { ...studio, state }]))!);
    // One that is off or can't run the agent isn't the place picked, so it is never named here.
    expect((["ready", "busy", "asleep", "signed_out", "offline"] as const).map(words)).toEqual(["Studio Mac, ready", "Studio Mac, busy", "Studio Mac, asleep", "Studio Mac, signed out", "Studio Mac, offline"]);
  });

  it("isn't there while there is only one place", () => {
    expect(whereShown(null)).toBeNull();
    expect(whereShown(choice("cloud", [cloud]))).toBeNull();
    const only: WhereOption = { where: "cloud", name: "Otterflo cloud", kind: "cloud" } as WhereOption;
    expect(whereShown({ options: [only], value: "cloud", onChange: () => undefined })).toBeNull();
  });
});
