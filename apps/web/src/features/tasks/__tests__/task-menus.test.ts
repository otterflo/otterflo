import { describe, expect, it } from "vitest";
import { labelFor } from "../task-menus";

describe("a typed label", () => {
  it("is the one its team uses already, whatever its case", () => {
    expect(labelFor("bug", ["Bug", "email"])).toBe("Bug");
    expect(labelFor("  EMAIL ", ["Bug", "email"])).toBe("email");
  });

  it("is a new one without what a list in a file can't hold", () => {
    expect(labelFor("needs copy, soon", ["Bug"])).toBe("needs copy soon");
    expect(labelFor("one\ntwo", [])).toBe("one two");
    expect(labelFor(" , ", ["Bug"])).toBe("");
  });
});
