import { describe, expect, it } from "vitest";
import type { Me, Team } from "@/lib/api/types";
import { createFakeMemoryClient, seedFakeMemory } from "../dev/fake-client";

const me = { id: "u_alex", name: "Alex Morgan", email: "alex@acme.example" } as Me["user"];
const team = (id: string, name: string): Team => ({ id, name, key: name.slice(0, 4).toUpperCase(), color: "orange", icon: "home", rootId: `root-${id}`, isGeneral: name === "General", memberCount: 3, isMember: true });
const teams = [team("t-gen", "General"), team("t-fern", "Fernway"), team("t-copper", "Coppervale"), team("t-hearth", "Hearth & Co."), team("t-sales", "Sales")];

function fake() {
  const world = seedFakeMemory(me, teams);
  return createFakeMemoryClient(async () => world);
}

describe("the fake memory client", () => {
  it("lists the demo's files with the workspace's real teamspaces", async () => {
    const { parts } = await fake().parts("ws", { past: true });
    const fernway = parts.find((part) => part.scope === "team" && part.team?.name === "Fernway");
    expect(fernway?.team?.id).toBe("t-fern");
    expect(fernway?.facts.map((fact) => fact.text)).toContain("Launch day is December 29, 2026.");
    expect(fernway?.past.map((fact) => fact.text)).toEqual(["Launch day is December 15, 2026."]);
    expect(parts.find((part) => part.scope === "personal")?.facts.some((fact) => fact.hidden)).toBe(true);
  });

  it("brings the replaced fact back when a save is undone, and the save back on restore", async () => {
    const client = fake();
    await client.forget("ws", "m_7q2x9k4d1w");
    let fernway = (await client.parts("ws", { past: true, teamId: "t-fern" })).parts.find((part) => part.scope === "team")!;
    expect(fernway.facts.map((fact) => fact.text)).toContain("Launch day is December 15, 2026.");
    expect(fernway.facts.map((fact) => fact.text)).not.toContain("Launch day is December 29, 2026.");
    expect((await client.forgotten("ws")).items.map((item) => item.id)).toContain("m_7q2x9k4d1w");
    await client.restore("ws", "m_7q2x9k4d1w");
    fernway = (await client.parts("ws", { past: true, teamId: "t-fern" })).parts.find((part) => part.scope === "team")!;
    expect(fernway.facts.map((fact) => fact.text)).toContain("Launch day is December 29, 2026.");
    expect(fernway.past.map((fact) => fact.text)).toContain("Launch day is December 15, 2026.");
  });

  it("moves a changed fact to Past, and corrects words in place", async () => {
    const client = fake();
    const changed = await client.edit("ws", "m_9a2s4d6f8g", { text: "Photo credits name the photographer and the trail.", changed: true });
    expect(changed.replaces).toBe("m_9a2s4d6f8g");
    const corrected = await client.edit("ws", "m_8f3k2q9x0a", { text: "Jordan Carter signs off on every trail photo before it goes out." });
    expect(corrected.id).toBe("m_8f3k2q9x0a");
    expect(corrected.confirmedBy.map((who) => who.userId)).toContain("u_alex");
  });

  it("keeps Recently remembered to unconfirmed saves of the week, and Keep takes one out", async () => {
    const client = fake();
    const before = (await client.recent("ws")).items.map((item) => item.memory.id);
    expect(before).toContain("m_7q2x9k4d1w");
    await client.keep("ws", "m_7q2x9k4d1w");
    expect((await client.recent("ws")).items.map((item) => item.memory.id)).not.toContain("m_7q2x9k4d1w");
  });

  it("refuses to share a hidden memory, and shares one with its place", async () => {
    const client = fake();
    await expect(client.share("ws", "m_5nx1c7h2pe")).rejects.toMatchObject({ status: 400 });
    const shared = await client.share("ws", "m_0b6t2r9wqm");
    expect(shared.status).toBe("added");
    expect(shared.memory?.team?.id).toBe("t-hearth");
  });

  it("forgets everything only with the count the person saw", async () => {
    const client = fake();
    await expect(client.forgetAll("ws", { scope: "team", teamId: "t-fern", count: 1 })).rejects.toMatchObject({ status: 409 });
    expect(await client.forgetAll("ws", { scope: "team", teamId: "t-fern", count: 4 })).toEqual({ forgotten: 4 });
  });

  it("adds a suggestion once, then answers 409", async () => {
    const client = fake();
    const [pending] = await client.suggestions("ws");
    expect(pending?.team?.name).toBe("Hearth & Co.");
    const added = await client.addSuggestion("ws", pending!.id, { text: "Holiday drop emails go out before 9 a.m. Eastern time." });
    expect(added.text).toBe("Holiday drop emails go out before 9 a.m. Eastern time.");
    await expect(client.addSuggestion("ws", pending!.id)).rejects.toMatchObject({ status: 409 });
    expect(await client.suggestions("ws")).toEqual([]);
  });

  it("changes a teamspace's mode", async () => {
    const client = fake();
    const settings = await client.patchSettings("ws", { teams: [{ teamId: "t-fern", mode: "ask" }] });
    expect(settings.teams.find((row) => row.teamId === "t-fern")?.mode).toBe("ask");
    expect(settings.teams.find((row) => row.teamId === "t-hearth")?.mode).toBe("ask");
  });
});
