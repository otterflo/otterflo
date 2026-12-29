import { describe, expect, it } from "vitest";
import { findSettings } from "../commands";
import { settingsFor, type SettingsViewer } from "../settings-nav";

const member: SettingsViewer = { manages: false, serverAdmin: false, server: "hosted", machines: false, computer: null };
const everything: SettingsViewer = { manages: true, serverAdmin: true, server: "self_hosted", machines: true, computer: "drives" };
/** The names ⌘K lists for what is typed. */
const found = (query: string, viewer: Partial<SettingsViewer> = {}) => findSettings(settingsFor({ ...member, ...viewer }), query).map(({ entry }) => entry.label);

describe("the pages of Settings in ⌘K", () => {
  it("are each found by their own name, first", () => {
    for (const viewer of [everything, { ...everything, server: "hosted" as const, computer: "folders" as const }]) {
      for (const { label } of settingsFor(viewer).flatMap((group) => group.entries)) {
        expect(found(label, viewer)[0]).toBe(label);
        expect(found(label.toLowerCase().slice(0, 4), viewer)).toContain(label);
      }
    }
  });

  it("are only those this person sees", () => {
    expect(found("runners")).toEqual([]);
    expect(found("runners", { manages: true })).toEqual(["Runners"]);
    expect(found("scoreboard", { manages: true })).toEqual([]);
    expect(found("scoreboard", { serverAdmin: true })).toEqual(["Scoreboard"]);
    expect(found("billing", { server: "self_hosted" })).toEqual([]);
    expect(found("drives")).toEqual([]);
  });

  it("are found by what people call what is on them, after those with such a name", () => {
    expect(found("password")).toEqual(["Account"]);
    expect(found("dark mode")).toEqual(["Look"]);
    expect(found("invite")).toEqual(["Members"]);
    expect(found("spending")).toEqual(["Usage", "Budgets"]);
    expect(found("invoice")).toEqual(["Billing"]);
    expect(found("team")[0]).toBe("Team Folders");
    // Only from the start of a word.
    expect(found("ode")).not.toContain("Look");
  });

  it("are found with the word Settings around them, which alone is Settings itself", () => {
    expect(found("settings members")).toEqual(["Members"]);
    expect(found("Billing settings")).toEqual(["Billing"]);
    expect(found("settings")).toEqual([]);
    expect(found("settings ")).toEqual([]);
  });

  it("stay out of an empty palette and a single letter, and are never more than five", () => {
    expect(found("")).toEqual([]);
    expect(found("a", everything)).toEqual([]);
    expect(found("ag", everything).length).toBeLessThanOrEqual(5);
    expect(found("er", everything)).toHaveLength(5);
  });

  it("say which of their group they are, and where the name matched", () => {
    expect(findSettings(settingsFor(member), "budg")).toMatchObject([{ entry: { page: "budgets" }, group: "Spend", ranges: [[0, 4]] }]);
    expect(findSettings(settingsFor(member), "password")).toMatchObject([{ entry: { page: "account" }, group: "You", ranges: [] }]);
  });
});
