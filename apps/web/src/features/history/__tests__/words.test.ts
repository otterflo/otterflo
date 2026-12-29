import { describe, expect, it } from "vitest";
import { EVERYTHING } from "../address";
import { filterWords, isFiltered, nothingWords } from "../words";

describe("what History says about its filters", () => {
  it("names who, where, or both", () => {
    expect(filterWords({ who: "agents", team: "t1" }, "Marketing")).toBe("Agents in Marketing");
    expect(filterWords({ who: "people", team: null }, null)).toBe("People");
    expect(filterWords({ who: "everyone", team: "private" }, "Private")).toBe("Private");
    expect([isFiltered(EVERYTHING), isFiltered({ who: "agents", team: null }), isFiltered({ who: "everyone", team: "t1" })]).toEqual([false, true, true]);
  });

  it("says what isn't there, and that it only looked so far", () => {
    expect(nothingWords(EVERYTHING, null, false)).toBe("Nothing has changed yet");
    expect(nothingWords({ who: "agents", team: null }, null, false)).toBe("No changes by agents yet");
    expect(nothingWords({ who: "everyone", team: "t1" }, "Marketing", false)).toBe("Nothing changed in Marketing yet");
    expect(nothingWords({ who: "people", team: "t1" }, "Marketing", true)).toBe("No changes by people in Marketing lately");
  });
});
