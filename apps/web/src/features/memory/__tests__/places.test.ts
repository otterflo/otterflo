import { describe, expect, it } from "vitest";
import type { Team } from "@/lib/api/types";
import { looksLikeSecret } from "../model";
import { memoryPlaces, placeKeyOf } from "../places";
import type { MemoryPart } from "../types";

/*
 * The Remember something dialog's "Where" (contracts/memory.md, "Scopes"), and its heads-up for a
 * fact that looks like a password or key ("Never stored").
 */

const team = (id: string, name: string, isGeneral = false): Team =>
  ({ id, name, key: name.slice(0, 4).toUpperCase(), color: "orange", icon: "home", rootId: `root-${id}`, isGeneral, memberCount: 3, isMember: true }) as Team;

const fernway = team("f", "Fernway");
const general = team("g", "General", true);
const project = { scope: "project", team: { id: "f", name: "Fernway" }, project: { id: "p", name: "Spring launch" }, canEdit: true } as MemoryPart;

describe("where a memory can go", () => {
  it("lists How we work, each teamspace with its projects, and Just for you", () => {
    const places = memoryPlaces({ workspaceName: "Acme Studio", canManage: true, teams: [general, fernway], canWrite: () => true, parts: [project] });
    expect(places.map((place) => place.label)).toEqual(["How we work", "General", "Fernway", "Fernway · Spring launch", "Just for you"]);
    expect(places.find((place) => place.key === "project:p")?.target).toEqual({ scope: "project", teamId: "f", projectId: "p" });
    expect(places.find((place) => place.key === "team:f")?.hint).toBe("Agents working in Fernway read it before their tasks.");
  });

  it("makes How we work a suggestion for a member, and a read-only teamspace too", () => {
    const places = memoryPlaces({ workspaceName: "Acme Studio", canManage: false, teams: [fernway], canWrite: () => false, parts: [] });
    expect(places.find((place) => place.key === "workspace")?.suggest).toBe(true);
    expect(places.find((place) => place.key === "team:f")?.suggest).toBe(true);
    expect(places.find((place) => place.key === "personal")?.suggest).toBe(false);
  });

  it("keys a Guide part and a memory the same way", () => {
    expect(placeKeyOf({ scope: "team", teamId: "f" })).toBe("team:f");
    expect(placeKeyOf({ scope: "personal" })).toBe("personal");
    expect(placeKeyOf({ scope: "project", team: { id: "f", name: "Fernway" }, project: { id: "p", name: "Spring launch" } })).toBe("project:p");
    expect(placeKeyOf({ scope: "team", team: { id: "f", name: "Fernway" }, project: null })).toBe("team:f");
  });
});

describe("a fact that looks like a secret", () => {
  it("catches keys, tokens and passwords with a value", () => {
    expect(looksLikeSecret("The staging key is sk-abcdefghijklmnopqrstuv")).toBe(true);
    expect(looksLikeSecret("Use ghp_abcdefghijklmnopqrstuvwxyz0123 for the repo")).toBe(true);
    expect(looksLikeSecret("The Wi-Fi password is Trail2026!")).toBe(true);
    expect(looksLikeSecret("Deploy token: 9f8e7d6c5b4a")).toBe(true);
  });

  it("lets ordinary facts through, where a credential lives included", () => {
    expect(looksLikeSecret("Launch emails go out on Thursdays at 9 AM.")).toBe(false);
    expect(looksLikeSecret("The password is in 1Password.")).toBe(false);
    expect(looksLikeSecret("Captions use sentence case, never Title Case.")).toBe(false);
  });
});
