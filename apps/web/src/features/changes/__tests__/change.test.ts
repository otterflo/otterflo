import { describe, expect, it } from "vitest";
import { calledAt, oneThingAt } from "../change";

describe("oneThingAt", () => {
  it("names the design that all of it is in, by its design.json or by an artboard", () => {
    expect(oneThingAt(["/Marketing/Invite screen/design.json", "/Marketing/Invite screen/assets/logo.png"])).toBe("Invite screen");
    expect(oneThingAt(["/Marketing/Launch/Posts/artboards/one.html", "/Marketing/Launch/Posts/artboards/two.html"])).toBe("Posts");
    // How designs were called before a file marked them.
    expect(oneThingAt(["/Marketing/Posts.design/artboards/one.html"])).toBe("Posts");
  });

  it("names the skill, also when a design is a part of it", () => {
    expect(oneThingAt(["/Sales/Launch email/SKILL.md", "/Sales/Launch email/templates/short.md"])).toBe("Launch email");
    expect(oneThingAt(["/Sales/launch email/Header/artboards/one.html", "/Sales/Launch email/SKILL.md"])).toBe("Launch email");
  });

  it("names nothing when one of them is somewhere else, or when nothing marks the folder", () => {
    expect(oneThingAt(["/Marketing/Invite screen/design.json", "/Marketing/notes.md"])).toBeNull();
    expect(oneThingAt(["/Marketing/Invite screen/design.json", "/Marketing/Invite screen 2/design.json"])).toBeNull();
    expect(oneThingAt(["/Marketing/Launch/plan.md", "/Marketing/Launch/pricing.md"])).toBeNull();
    // A team folder stays a folder, whatever is in it.
    expect(oneThingAt(["/Marketing/SKILL.md", "/Marketing/notes.md"])).toBeNull();
    expect(oneThingAt([])).toBeNull();
  });

  it("calls it what its own file is called", () => {
    expect(calledAt("/Marketing/Invite screen/design.json")).toBe("Invite screen");
    expect(calledAt("/Marketing/Posts.design/artboards/on-a-phone.html")).toBe("On a phone of Posts");
    expect(calledAt("/Sales/Launch email/SKILL.md")).toBe("Launch email");
  });
});
