import { describe, expect, it } from "vitest";
import { hiddenWords, personForEmail } from "../share-dialog";

describe("sharing a chat", () => {
  it("finds a member by the address typed, in any case", () => {
    const people = [{ email: "sam@acme.example" }, { email: "dana@acme.example" }];
    expect(personForEmail(people, " Dana@Acme.example ")).toBe(people[1]);
    expect(personForEmail(people, "quinn@other.example")).toBeNull();
  });

  it("says what stays hidden from somebody, and how much of the chat that is", () => {
    expect(hiddenWords("Casey Reed", [{ name: "Sales", items: 1 }])).toEqual({
      title: "Casey can't see Sales",
      note: "Shared with those parts hidden: Casey sees the answers, not the 1 item from Sales",
    });
    const three = [
      { name: "Sales", items: 3 },
      { name: "Marketing", items: 2 },
      { name: "Orders database", items: 13 },
    ];
    expect(hiddenWords("Casey Reed", three)).toEqual({
      title: "Casey can't see Sales, Marketing and Orders database",
      note: "Shared with those parts hidden: Casey sees the answers, not the 18 items from Sales, Marketing and Orders database",
    });
  });
});
