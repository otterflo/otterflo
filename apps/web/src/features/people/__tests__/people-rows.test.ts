import { describe, expect, it } from "vitest";
import { agentRows, peopleRows, whoRef, type Person } from "../people-rows";

const person = (userId: string, name: string, email = `${userId}@acme.example`): Person => ({ userId, name, email, image: null });
const ALEX = person("alex", "Alex Morgan");
const names = (rows: ReturnType<typeof peopleRows>) => rows.map(({ who }) => who.name);

describe("peopleRows", () => {
  it("has you first, then everyone else by name", () => {
    const rows = peopleRows({ me: person("sam", "Sam Taylor"), members: [person("sam", "Sam Taylor"), person("riley", "Riley Moore"), ALEX] });
    expect(names(rows)).toEqual(["Sam Taylor", "Alex Morgan", "Riley Moore"]);
    expect(rows.map(({ you }) => you)).toEqual([true, false, false]);
  });

  it("has you before the others are here", () => {
    expect(names(peopleRows({ me: ALEX, members: undefined }))).toEqual(["Alex Morgan"]);
  });

  it("leaves one person out", () => {
    const members = [ALEX, person("sam", "Sam Taylor")];
    expect(names(peopleRows({ me: ALEX, members, exclude: "alex" }))).toEqual(["Sam Taylor"]);
    expect(names(peopleRows({ me: ALEX, members, exclude: "sam", chosen: { type: "user", id: "sam", name: "Sam Taylor" } }))).toEqual(["Alex Morgan"]);
  });

  it("tells two people with one name apart by their email, and nobody else", () => {
    const rows = peopleRows({ me: ALEX, members: [ALEX, person("s1", "Sam Taylor"), person("s2", "sam taylor"), person("riley", "Riley Moore")] });
    expect(rows.map(({ email }) => email)).toEqual([undefined, undefined, "s1@acme.example", "s2@acme.example"]);
  });

  it("calls someone without a name by their email, once", () => {
    expect(peopleRows({ me: ALEX, members: [ALEX, person("dana", " ", "dana@acme.example"), person("sam", "", "dana@acme.example")] }).slice(1)).toEqual([
      { who: { type: "user", id: "dana", name: "dana@acme.example" }, picture: null, you: false },
      { who: { type: "user", id: "sam", name: "dana@acme.example" }, picture: null, you: false },
    ]);
    expect(names(peopleRows({ me: person("alex", "", ""), members: [] }))).toEqual(["No name"]);
  });

  it("keeps who is chosen after they left, by the name the task still has", () => {
    const chosen = { type: "user", id: "quinn", name: "Quinn Foster" } as const;
    expect(names(peopleRows({ me: ALEX, members: [ALEX], chosen }))).toEqual(["Alex Morgan", "Quinn Foster"]);
    expect(names(peopleRows({ me: ALEX, members: [ALEX], chosen: { ...chosen, name: null } }))).toEqual(["Alex Morgan", "Former member"]);
  });

  it("says that someone has left only when the others are here", () => {
    expect(names(peopleRows({ me: ALEX, members: undefined, chosen: { type: "user", id: "sam" } }))).toEqual(["Alex Morgan"]);
    expect(names(peopleRows({ me: ALEX, members: undefined, chosen: { type: "user", id: "sam", name: "Sam Taylor" } }))).toEqual(["Alex Morgan", "Sam Taylor"]);
  });

  it("doesn't list a chosen person twice, or an agent among people", () => {
    expect(names(peopleRows({ me: ALEX, members: [ALEX], chosen: { type: "user", id: "alex", name: "Alex Morgan" } }))).toEqual(["Alex Morgan"]);
    expect(names(peopleRows({ me: ALEX, members: [ALEX], chosen: { type: "agent", id: "codex", name: "Codex" } }))).toEqual(["Alex Morgan"]);
  });
});

describe("agentRows", () => {
  const agents = [
    { id: "otterflo", name: "Otterflo agent" },
    { id: "codex", name: "Codex" },
  ];

  it("keeps the page's order and words", () => {
    expect(agentRows(agents, { type: "agent", id: "codex", name: "Codex" }).map(({ who }) => who.name)).toEqual(["Otterflo agent", "Codex"]);
    expect(agentRows()).toEqual([]);
  });

  it("keeps the chosen agent when the page doesn't offer it", () => {
    expect(agentRows([], { type: "agent", id: "claude-code", name: "Claude Code" })).toEqual([{ who: { type: "agent", id: "claude-code", name: "Claude Code" } }]);
    expect(agentRows(undefined, { type: "agent", id: "otterflo" }).map(({ who }) => who.name)).toEqual(["Otterflo"]);
    expect(agentRows([], { type: "user", id: "sam", name: "Sam Taylor" })).toEqual([]);
  });
});

it("names a person or an agent as the tasks API does", () => {
  expect(whoRef({ type: "user", id: "u-1" })).toBe("user:u-1");
  expect(whoRef({ type: "agent", id: "codex" })).toBe("agent:codex");
});
