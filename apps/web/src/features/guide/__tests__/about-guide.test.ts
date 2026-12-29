import { describe, expect, it } from "vitest";
import { aboutGuide, aboutMemory, aboutSkill } from "../about-guide";

const page = aboutGuide(null);
const sales = aboutGuide({ id: "t-sales", name: "Sales" });

describe("what a message beside the Guide is about", () => {
  it("is all of it, or a team folder's part by its team", () => {
    expect(page).toMatchObject({ kind: "guide", id: "workspace", label: "Guide" });
    expect(sales).toMatchObject({ kind: "guide", id: "t-sales", label: "Guide for Sales" });
  });

  it("is one thing agents remember, on the page it is on, and never a person's own", () => {
    const memory = { id: "m_7q2x", text: "The January release is on January 12", scope: "team" as const };
    expect(aboutMemory(sales, memory)).toMatchObject({ kind: "guide", id: "t-sales", label: memory.text, parts: [{ kind: "memory", label: memory.text, id: "m_7q2x" }] });
    expect(aboutMemory(page, { ...memory, scope: "personal" })).toBeNull();
  });

  it("is a skill by its folder, or as a part of the Guide where it has none", () => {
    expect(aboutSkill(page, { id: "s1", title: "Write a help article", scope: "workspace" })).toMatchObject({ kind: "guide", id: "workspace", parts: [{ kind: "skill", label: "Write a help article", id: "s1" }] });
    expect(aboutSkill(sales, { id: "n1", title: "Renewal email", scope: "team" })).toMatchObject({ kind: "node", id: "n1", label: "Renewal email" });
    expect(aboutSkill(sales, { id: "n1", title: "Renewal email", scope: "team" }).parts).toBeUndefined();
  });
});
