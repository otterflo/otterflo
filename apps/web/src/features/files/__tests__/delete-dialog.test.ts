import { describe, expect, it } from "vitest";
import { goneFor } from "../delete-dialog";

const named = (...names: string[]) => names.map((name) => ({ name }));

describe("for whom a deleted item goes away", () => {
  it("is everyone in its team folder", () => {
    expect(goneFor({ teamName: "Marketing", own: false, people: [] })).toBe("for everyone in Marketing");
  });

  it("is only you in Private, and whoever you shared it with", () => {
    expect(goneFor({ teamName: null, own: true, people: [] })).toBe("from Private");
    expect(goneFor({ teamName: null, own: true, people: named("Casey Reed", "Jordan Hayes") })).toBe("from Private, also for Casey Reed and Jordan Hayes");
    expect(goneFor({ teamName: null, own: true, people: named("Casey Reed", "Jordan Hayes", "Sam Taylor") })).toBe("from Private, also for Casey Reed and 2 others");
  });

  it("is everyone who has it, in somebody else's folder and where the folder has no name here", () => {
    expect(goneFor({ teamName: null, own: false, people: [] })).toBe("for everyone who can open it");
    expect(goneFor({ teamName: "", own: false, people: [] })).toBe("for everyone who can open it");
  });
});
