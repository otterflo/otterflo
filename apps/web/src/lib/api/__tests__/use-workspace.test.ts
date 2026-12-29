import { describe, expect, it } from "vitest";
import { initials } from "../use-workspace";

describe("a person's initials", () => {
  it("are the first letters of the first and the last name, or of an address", () => {
    expect(initials("Alex Morgan")).toBe("AM");
    expect(initials("Alex de la Morgan")).toBe("AM");
    expect(initials("sam@acme.example")).toBe("S");
    expect(initials("dana.brooks@acme.example")).toBe("DB");
    expect(initials("  ")).toBe("?");
  });

  it("are whole letters, also where a name starts with an emoji", () => {
    expect(initials("🦦")).toBe("🦦");
    expect(initials("🦦 Dana")).toBe("🦦D");
    expect(initials("山田 太郎")).toBe("山太");
  });
});
