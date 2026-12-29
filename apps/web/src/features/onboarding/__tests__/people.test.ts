import { describe, expect, it } from "vitest";
import { addPeople, continueLabel, initialPicks, invitationsLabel, peopleToInvite, pickAll, readAddresses, setPick, type PeopleChoice } from "../people";
import { rowsFromSuggestions, toggleTeam } from "../teams";

const colleagues = [
  { userId: "u1", name: "Riley Moore", email: "Riley@acme.example", image: null },
  { userId: "u2", name: "Dana Brooks", email: "dana@acme.example", image: null },
];
const folders = rowsFromSuggestions([
  { key: "product", name: "Product", color: "indigo", icon: "code", starters: [], on: true, note: null },
  { key: "sales", name: "Sales", color: "violet", icon: "chart", starters: [], on: true, note: null },
]);

it("Continue says how many people it emails", () => {
  expect([0, 1, 12].map(continueLabel)).toEqual(["Continue", "Continue and invite 1", "Continue and invite 12"]);
});

describe("addresses somebody types or pastes", () => {
  it("come one by one from a list, with commas, semicolons, spaces or line breaks", () => {
    expect(readAddresses("casey@acme.example, sam@acme.example;quinn@clinic.example\njordan@acme.example avery@acme.example", null).emails).toEqual([
      "casey@acme.example",
      "sam@acme.example",
      "quinn@clinic.example",
      "jordan@acme.example",
      "avery@acme.example",
    ]);
  });

  it("are at the company's own domain when only a name is there", () => {
    expect(readAddresses("Avery", "acme.example")).toEqual({ emails: ["avery@acme.example"], rejected: [] });
    expect(readAddresses("avery", null)).toEqual({ emails: [], rejected: ["avery"] });
    expect(readAddresses("casey, dana;riley\nsam\tquinn", "acme.example").emails.map((email) => email.split("@")[0])).toEqual(["casey", "dana", "riley", "sam", "quinn"]);
  });

  it("lose the name in front of them, and never make an address of it", () => {
    expect(readAddresses('"Cole, Avery" <Avery@acme.example>, Sam Taylor <sam@acme.example>', "acme.example")).toEqual({
      emails: ["avery@acme.example", "sam@acme.example"],
      rejected: [],
    });
    expect(readAddresses("Avery Cole", "acme.example")).toEqual({ emails: [], rejected: ["Avery Cole"] });
    const both = { emails: ["avery@acme.example", "drew.ellis@acme.example"], rejected: [] };
    expect(readAddresses("Cole, Avery <avery@acme.example>; Ellis, Drew <drew.ellis@acme.example>", "acme.example")).toEqual(both);
    expect(readAddresses("Avery Cole avery@acme.example\nDrew drew.ellis@acme.example", "acme.example")).toEqual(both);
    expect(readAddresses("Avery\tavery@acme.example\nDrew\tdrew.ellis@acme.example", "acme.example")).toEqual(both);
    expect(readAddresses("Avery Cole (avery@acme.example)\r\nEllis, Drew <drew.ellis@acme.example>\r\n", "acme.example")).toEqual(both);
  });

  it("all come from a list where only some have a name in front", () => {
    expect(readAddresses("drew@acme.example, Avery Cole <avery@acme.example>, sam@acme.example", "acme.example")).toEqual({
      emails: ["drew@acme.example", "avery@acme.example", "sam@acme.example"],
      rejected: [],
    });
  });

  it("are never guessed from a name beside whole ones: it is handed back", () => {
    expect(readAddresses("casey, sam@clinic.example", "acme.example")).toEqual({ emails: ["sam@clinic.example"], rejected: ["casey"] });
    expect(readAddresses("Drew,Ellis,drew@acme.example", "acme.example")).toEqual({ emails: ["drew@acme.example"], rejected: ["Drew", "Ellis"] });
    expect(readAddresses("Jordan Hayes <jordan@acme.example>, not an address", "acme.example")).toEqual({ emails: ["jordan@acme.example"], rejected: ["not an address"] });
  });

  it("count once, and what isn't one is handed back", () => {
    expect(readAddresses("casey@acme.example, CASEY@acme.example", null).emails).toEqual(["casey@acme.example"]);
    expect(readAddresses("casey@, @acme.example, a@b", "acme.example")).toEqual({ emails: [], rejected: ["casey@", "@acme.example", "a@b"] });
    expect(readAddresses(`${"a".repeat(250)}@acme.example`, null).emails).toEqual([]);
  });
});

describe("adding people", () => {
  const none: PeopleChoice = { picks: initialPicks(colleagues), typed: [] };
  const beside = { domain: "acme.example", ownEmail: "alex@acme.example", colleagues, role: "member", folder: null } as const;

  it("puts them in the folder picked beside the field, once", () => {
    const one = addPeople(none, "casey", { ...beside, folder: "sales" });
    expect(one).toMatchObject({ typed: [{ email: "casey@acme.example", role: "member", folder: "sales" }], rest: "", problem: null });
    const again = addPeople(one, "casey@acme.example, sam@acme.example", { ...beside, role: "admin" });
    expect(again.typed).toEqual([
      { email: "casey@acme.example", role: "member", folder: "sales" },
      { email: "sam@acme.example", role: "admin", folder: null },
    ]);
  });

  it("ticks a colleague who is suggested already instead of naming them twice", () => {
    const without = { ...none, picks: setPick(none.picks, "u1", { checked: false }) };
    const added = addPeople(without, "riley@acme.example", { ...beside, folder: "product" });
    expect(added.typed).toEqual([]);
    expect(added.picks[0]).toEqual({ userId: "u1", checked: true, role: "member", folder: "product" });
    // One who has their tick keeps the folder they were given, until another one is picked beside the field.
    expect(addPeople(added, "riley", beside).picks[0]).toMatchObject({ folder: "product" });
    expect(addPeople(added, "riley", { ...beside, role: "admin", folder: "sales" }).picks[0]).toMatchObject({ checked: true, role: "admin", folder: "sales" });
  });

  it("says whom to show: the last one, on whichever list they are", () => {
    expect(addPeople(none, "casey, Dana@acme.example", beside).newest).toBe("dana@acme.example");
    expect(addPeople(none, "dana, casey", beside).newest).toBe("casey@acme.example");
    expect(addPeople(none, "not an address", beside).newest).toBeUndefined();
  });

  it("leaves everybody out at once, and takes them in again with what they were given", () => {
    const given = setPick(none.picks, "u1", { folder: "product", role: "admin" });
    expect(peopleToInvite(colleagues, { picks: pickAll(given, false), typed: [] }, folders)).toEqual([]);
    expect(pickAll(pickAll(given, false), true)).toEqual(given);
  });

  it("keeps what isn't an address in the field, and says so", () => {
    const added = addPeople(none, "casey@acme.example, sam@, quinn@", beside);
    expect(added.typed.map((person) => person.email)).toEqual(["casey@acme.example"]);
    expect(added).toMatchObject({ rest: "sam@, quinn@", problem: "“sam@” isn't an email address." });
  });

  it("doesn't invite the person themselves", () => {
    expect(addPeople(none, "alex", beside)).toMatchObject({ typed: [], rest: "", problem: "That's you." });
  });
});

describe("who gets an invitation", () => {
  it("is every ticked colleague and every typed address, once, with their folder", () => {
    let picks = initialPicks(colleagues);
    picks = setPick(picks, "u1", { folder: "product" });
    picks = setPick(picks, "u2", { checked: false });
    const typed = [
      { email: "sam@clinic.example", role: "admin" as const, folder: null },
      { email: "riley@acme.example", role: "admin" as const, folder: null },
    ];
    expect(peopleToInvite(colleagues, { picks, typed }, folders)).toEqual([
      { email: "riley@acme.example", role: "member", folder: "product" },
      { email: "sam@clinic.example", role: "admin", folder: null },
    ]);
  });

  it("comes into General alone when their folder was switched off again", () => {
    const typed = [{ email: "sam@acme.example", role: "member" as const, folder: "sales" }];
    expect(peopleToInvite([], { picks: [], typed }, toggleTeam(folders, "sales", false))).toEqual([{ email: "sam@acme.example", role: "member", folder: null }]);
  });

  it("is counted beside the heading", () => {
    expect(invitationsLabel(0)).toBe("Optional");
    expect(invitationsLabel(1)).toBe("1 invitation");
    expect(invitationsLabel(5)).toBe("5 invitations");
  });
});
