import { describe, expect, it } from "vitest";
import { audienceRows, audiencesFor, previewAudienceName } from "../audiences";

const finance = { id: "aud-1", name: "Finance", members: 4, access: "visible" };
const everyone = { id: null, name: "Default", members: 23, access: "masked" };

describe("audiencesFor", () => {
  it("reads a map by binding id", () => {
    expect(audiencesFor({ rv7k2m: [finance, everyone] }, "rv7k2m")).toEqual([
      { id: "aud-1", name: "Finance", members: 4, access: "visible", yours: false, previewing: false },
      { id: null, name: "Default", members: 23, access: "masked", yours: false, previewing: false },
    ]);
  });

  it("reads the contract's list, with the caller's audience and the previewed one", () => {
    const answer = [
      {
        binding: "rv7k2m",
        source: { id: "s1", name: "Larkspur demo" },
        audiences: [
          { id: "aud-2", name: "Support", members: 1, access: "masked", columns: [], yours: false, previewing: true },
          { id: "aud-1", name: "Finance", members: 1, access: "visible", columns: [], yours: true, previewing: false },
          { id: null, name: "Default", members: 0, access: "hidden", columns: [], yours: false, previewing: false },
        ],
      },
    ];
    expect(audiencesFor(answer, "rv7k2m").map((item) => [item.name, item.yours, item.previewing])).toEqual([
      ["Support", false, true],
      ["Finance", true, false],
      ["Default", false, false],
    ]);
    expect(previewAudienceName(answer, ["other", "rv7k2m"])).toBe("Support");
    expect(previewAudienceName(answer, ["other"])).toBeNull();
  });

  it("reads a list of bindings with their audiences", () => {
    expect(audiencesFor([{ binding: "other", audiences: [] }, { binding: "rv7k2m", audiences: [finance] }], "rv7k2m")).toHaveLength(1);
    expect(audiencesFor([{ bindingId: "rv7k2m", audiences: [finance] }], "rv7k2m")).toHaveLength(1);
  });

  it("reads other names for counts and levels, and fails closed on an unknown level", () => {
    expect(audiencesFor({ b: [{ id: "a", name: "Support", memberCount: 7, level: "masked" }] }, "b")[0]).toMatchObject({ members: 7, access: "masked" });
    expect(audiencesFor({ b: [{ id: "a", name: "Support", members: ["u1", "u2"], access: "strange" }] }, "b")[0]).toMatchObject({
      members: 2,
      access: "hidden",
    });
  });

  it("answers nothing for a binding it doesn't list", () => {
    expect(audiencesFor({ other: [finance] }, "rv7k2m")).toEqual([]);
    expect(audiencesFor(null, "rv7k2m")).toEqual([]);
  });
});

describe("audienceRows", () => {
  it("names each row as W108 does, the default audience last", () => {
    expect(
      audienceRows([
        { id: null, name: "Default", members: 23, access: "masked", yours: false, previewing: false },
        { id: "aud-1", name: "Finance", members: 4, access: "visible", yours: false, previewing: false },
        { id: "aud-2", name: "Support", members: 1, access: "hidden", yours: false, previewing: false },
      ]),
    ).toEqual([
      { key: "aud-1", label: "Finance", people: "4 people", access: "visible", yours: false },
      { key: "aud-2", label: "Support, hidden", people: "1 person", access: "hidden", yours: false },
      { key: "default", label: "Everyone else, masked", people: "23 people", access: "masked", yours: false },
    ]);
  });
});
