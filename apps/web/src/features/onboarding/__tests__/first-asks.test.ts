import { describe, expect, it } from "vitest";
import type { Team } from "@/lib/api/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { brandStillThere, firstAsks, joinedAsks, stillAsks, type AskCompany, type FirstAsk } from "../first-asks";
import { fixtureState } from "../fixtures";
import type { BusinessType, CompanyLink } from "../types";

const team = (name: string, icon: string, more: Partial<Team> = {}): Team => ({
  id: `t-${name}`,
  name,
  key: name.slice(0, 3).toUpperCase(),
  color: "indigo",
  icon,
  rootId: `r-${name}`,
  isGeneral: false,
  memberCount: 1,
  isMember: true,
  ...more,
});
const GENERAL = team("General", "home", { isGeneral: true });
const SUPPORT = team("Support", "support");
const MARKETING = team("Marketing", "megaphone");
const SALES = team("Sales", "chart");

/** What setup knows when nothing was found: no website, no logo, no colors. */
const NOTHING: AskCompany = { website: null, description: null, businessType: "other", colors: [], logo: null, links: [], folder: "/General/Company" };
const FOUND: AskCompany = { ...NOTHING, ...fixtureState().company };
const LINKS: CompanyLink[] = [
  { kind: "help", url: "https://help.acme.example/" },
  { kind: "changelog", url: "https://acme.example/whats-new" },
];
const titles = (asks: readonly FirstAsk[]) => asks.map(({ title }) => title);
const byId = (asks: readonly FirstAsk[], id: string) => asks.find((ask) => ask.id === id);

describe("the first things to ask for", () => {
  it("are three that fit what the website has, each of another kind", () => {
    const asks = firstAsks("Acme", { ...FOUND, links: LINKS }, [GENERAL, SUPPORT, MARKETING]);
    expect(asks.map(({ kind, title, why, team }) => [kind, title, why, team?.name])).toEqual([
      ["page", "Write a help article", "For your help center", "Support"],
      ["design", "Draw a one-page pitch", "With your logo and colors", "Marketing"],
      ["sheet", "Plan a month of posts", "From your What's new page", "Marketing"],
    ]);
    expect(asks.map(({ prompt }) => prompt)).toEqual([
      "Write a help article for our help center. Read https://help.acme.example first, pick one thing customers need that's missing, and explain it step by step.",
      "Draw a one-page pitch for Acme: what it does, who it's for and how to start. Use the logo and colors in General/Company/brand.",
      "Plan a month of posts for Acme as a sheet: the week, the post and where it goes. Start from https://acme.example/whats-new.",
    ]);
  });

  it("fit anyone when nothing is known", () => {
    for (const company of [null, NOTHING]) {
      const asks = firstAsks("Acme", company, [GENERAL]);
      expect(titles(asks)).toEqual(["Draw a one-page pitch", "Plan next week as tasks", "Write down how we work"]);
      expect(asks.every(({ why }) => why === undefined)).toBe(true);
      expect(asks.every((ask) => ask.team === GENERAL)).toBe(true);
      expect(asks[0]!.prompt).toBe("Draw a one-page pitch for Acme: what it does, who it's for and how to start. Ask me what you need to know first.");
    }
  });

  it("name only what was found of the brand", () => {
    const pitch = (company: Partial<AskCompany>) => byId(firstAsks("Acme", { ...FOUND, ...company }, [GENERAL]), "pitch")!;
    expect(pitch({ logo: null })).toMatchObject({ why: "With your colors", prompt: expect.stringMatching(/Use the colors in General\/Company\/brand\.$/) });
    expect(pitch({ colors: [] })).toMatchObject({ why: "With your logo", prompt: expect.stringMatching(/Use the logo in General\/Company\/brand\.$/) });
    const plain = pitch({ colors: [], logo: null });
    expect(plain.why).toBeUndefined();
    expect(plain.prompt).not.toMatch(/logo|color|brand/);
  });

  it("start from the website where it has no help page and no blog", () => {
    const asks = firstAsks("Acme", { ...FOUND, links: [] }, [GENERAL]);
    expect(titles(asks)).toEqual(["Draw a one-page pitch", "Three things to fix on our website", "Plan next week as tasks"]);
    expect(byId(asks, "website")).toMatchObject({ why: "From acme.example", prompt: expect.stringMatching(/^Read https:\/\/acme\.example the way a new customer would/) });
  });

  it("take a folder for support or marketing for a reason to write, and say nothing that isn't known", () => {
    const asks = firstAsks("Acme", NOTHING, [GENERAL, team("Customer success", "people"), MARKETING]);
    expect(titles(asks)).toEqual(["Write a help article", "Draw a one-page pitch", "Plan a month of posts"]);
    expect(asks.every(({ why }) => why === undefined)).toBe(true);
    expect(asks[0]!.team?.name).toBe("Customer success");
    expect(asks.map(({ prompt }) => prompt).join(" ")).not.toMatch(/https?:|help center|Start from/);
  });

  it("call the page by its name", () => {
    const from = (...links: CompanyLink[]) => firstAsks("Acme", { ...FOUND, links }, [GENERAL]);
    expect(byId(from({ kind: "docs", url: "https://docs.acme.example/" }), "help")).toMatchObject({ why: "For your docs", prompt: expect.stringContaining("for our docs. Read https://docs.acme.example first") });
    expect(byId(from({ kind: "blog", url: "https://acme.example/blog" }, LINKS[1]!), "posts")).toMatchObject({ why: "From your blog", prompt: expect.stringContaining("Start from https://acme.example/blog.") });
    // Pages that give no card of their own.
    expect(titles(from({ kind: "pricing", url: "https://acme.example/pricing" }, { kind: "careers", url: "https://acme.example/jobs" }))).toEqual(titles(from()));
  });

  it.each<[BusinessType, string, string]>([
    ["agency", "Write a proposal to reuse", "Sales"],
    ["services", "Write a proposal to reuse", "Sales"],
    ["ecommerce", "Answer what customers ask", "Support"],
    ["healthcare", "Write a welcome page", "Support"],
    ["education", "Write a welcome page", "General"],
    ["nonprofit", "Write a page for donors", "Sales"],
  ])("begin with what the business needs: %s", (businessType, title, folder) => {
    const asks = firstAsks("Acme", { ...FOUND, links: LINKS, businessType }, [GENERAL, SALES, SUPPORT, MARKETING]);
    expect(asks[0]).toMatchObject({ kind: "page", title });
    expect(asks[0]!.team?.name).toBe(folder);
    // One of each kind: the help article waits for its turn.
    expect(titles(asks).slice(1)).toEqual(["Draw a one-page pitch", "Plan a month of posts"]);
  });

  it.each<BusinessType>(["software", "other"])("have nothing of their own for %s", (businessType) => {
    expect(byId(firstAsks("Acme", { ...FOUND, businessType }, [GENERAL]), "business")).toBeUndefined();
  });

  it("start in no folder the person isn't in", () => {
    const asks = firstAsks("Acme", { ...FOUND, links: LINKS }, [GENERAL, { ...SUPPORT, isMember: false }, { ...MARKETING, isMember: false }]);
    expect(asks.every((ask) => ask.team === GENERAL)).toBe(true);
    expect(firstAsks("Acme", null, []).every((ask) => ask.team === null)).toBe(true);
  });

  it("are always three, and their words end in a full sentence", () => {
    const types: BusinessType[] = ["software", "agency", "ecommerce", "healthcare", "services", "nonprofit", "education", "other"];
    for (const businessType of types)
      for (const company of [NOTHING, FOUND, { ...FOUND, links: LINKS }])
        for (const teams of [[GENERAL], [GENERAL, SUPPORT, MARKETING, SALES]]) {
          const asks = firstAsks("Acme", { ...company, businessType }, teams);
          expect(asks).toHaveLength(3);
          expect(new Set(titles(asks)).size).toBe(3);
          for (const { prompt } of asks) expect(prompt).toMatch(/^[A-Z][^]*[.?]$/);
          for (const { prompt } of asks) expect(prompt).not.toMatch(/undefined|null|picture|image|screenshot/);
        }
  });

  it("are two for somebody who has just joined, about what they can open", () => {
    const asks = joinedAsks("Acme");
    expect(titles(asks)).toEqual(["Show me around", "Plan my week as tasks"]);
    expect(asks[0]!.prompt).toBe("Show me around Acme: what is in the folders I can open, what changed lately, and what should I read first?");
    expect(asks.every((ask) => ask.team === null && ask.why === undefined)).toBe(true);
  });
});

describe("the brand on the cards", () => {
  const files = (...paths: string[]) =>
    loadTree(
      emptyTree,
      fullTree(paths.map((path) => node({ id: path, name: path.split("/").at(-1)!, parentId: path.split("/").slice(0, -1).join("/") || null }))),
    );
  const folders = ["/General", "/General/Company", "/General/Company/brand"];

  it("is what its files still say", () => {
    expect(brandStillThere(FOUND, files(...folders, "/General/Company/brand/logo.png", "/General/Company/brand/tokens.json"))).toEqual(FOUND);
    expect(brandStillThere(FOUND, files(...folders, "/General/Company/brand/tokens.json"))).toMatchObject({ logo: null, colors: FOUND.colors });
    expect(brandStillThere(FOUND, files(...folders, "/General/Company/brand/logo.png"))).toMatchObject({ logo: FOUND.logo, colors: [] });
    expect(brandStillThere(FOUND, files("/General"))).toMatchObject({ logo: null, colors: [], website: FOUND.website });
  });
});

describe("whether a card is still the one in the box", () => {
  const ask = byId(firstAsks("Acme", { ...FOUND, links: LINKS }, [GENERAL, SUPPORT]), "help")!;

  it("stays while its words are changed a little", () => {
    expect(stillAsks(ask, ask.prompt)).toBe(true);
    expect(stillAsks(ask, "Write a help article on importing customers, with one step for each click")).toBe(true);
    expect(stillAsks(ask, `Please ${ask.prompt}`)).toBe(true);
    expect(stillAsks(ask, ask.prompt.replace("one thing", "two things"))).toBe(true);
  });

  it("tells the cards of one page apart", () => {
    const types: BusinessType[] = ["software", "agency", "ecommerce", "healthcare", "services", "nonprofit", "education", "other"];
    const pages = types.flatMap((businessType) =>
      [NOTHING, FOUND, { ...FOUND, links: LINKS }].flatMap((company) => [[GENERAL], [GENERAL, SUPPORT, MARKETING, SALES]].map((teams) => firstAsks("Acme", { ...company, businessType }, teams))),
    );
    for (const asks of [...pages, joinedAsks("Acme")]) for (const { prompt } of asks) expect(asks.filter((ask) => stillAsks(ask, prompt))).toHaveLength(1);
  });

  it("is over once something else is there", () => {
    for (const words of ["", "W", "What", "Write a hello to the whole team", "What can you do?"]) expect(stillAsks(ask, words)).toBe(false);
  });
});
