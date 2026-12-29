/**
 * The first things to ask for, as three cards under Home's message box: on a company's first day, in a
 * workspace with nothing in it, and for somebody who has just joined. They are chosen here, with no
 * model call, from what the company's website showed and from the team folders there are. A card says
 * only what is known: never what a page is missing or what the company sells, and it promises no pictures.
 */
import type { Team } from "@/lib/api/types";
import { nodeAtPath, type TreeState } from "@/lib/tree/tree-state";
import { pageName } from "./lookup";
import type { BusinessType, CompanyLink, OnboardingState } from "./types";

/** What comes out of it. Each has its own drawing and icon (./ask-pictures.tsx). */
export type AskKind = "page" | "design" | "sheet" | "tasks" | "folders";

export interface FirstAsk {
  id: string;
  kind: AskKind;
  title: string;
  /** Why this one, for what was really found: "With your logo and colors". */
  why?: string;
  /** The words for the message box. */
  prompt: string;
  /** Whose folder the chat starts in; null for all folders. */
  team: Team | null;
}

/** What setup knows of the company, as far as the cards need it. */
export type AskCompany = Pick<OnboardingState["company"], "website" | "description" | "businessType" | "colors" | "logo" | "links" | "folder">;

type OwnAsk = Pick<FirstAsk, "title" | "prompt"> & {
  /** The team folders it belongs in, by their `icon`. */
  icons: readonly string[];
};

const PROPOSAL: OwnAsk = {
  title: "Write a proposal to reuse",
  prompt: "Write a proposal we can reuse for new clients. Ask me two or three questions first.",
  icons: ["chart", "briefcase"],
};

/** What a kind of company needs before anything else. A software company's comes from its website instead. */
const FOR_THE_BUSINESS: Partial<Record<BusinessType, OwnAsk>> = {
  agency: PROPOSAL,
  services: PROPOSAL,
  ecommerce: {
    title: "Answer what customers ask",
    prompt: "Write short answers to what customers ask most before they buy, such as shipping and returns. Ask me two or three questions first.",
    icons: ["support"],
  },
  healthcare: {
    title: "Write a welcome page",
    prompt: "Write a welcome page for new patients: what to bring, what happens on the first visit and who to ask. Ask me two or three questions first.",
    icons: ["support"],
  },
  education: {
    title: "Write a welcome page",
    prompt: "Write a welcome page for new students: what happens in the first weeks and who to ask. Ask me two or three questions first.",
    icons: [],
  },
  nonprofit: {
    title: "Write a page for donors",
    prompt: "Write a page for donors: what we do, what a gift makes possible and how to give. Ask me two or three questions first.",
    icons: ["chart", "megaphone"],
  },
};

/** An address as people write it. */
const withoutSlash = (url: string) => url.replace(/\/$/, "");

/** Three things to ask in this workspace. `company` is null where nobody set one up. */
export function firstAsks(name: string, company: AskCompany | null, teams: readonly Team[]): FirstAsk[] {
  const own = teams.filter((team) => team.isGeneral || team.isMember);
  const general = own.find((team) => team.isGeneral) ?? null;
  const folderFor = (...icons: readonly string[]) => icons.map((icon) => own.find((team) => team.icon === icon)).find(Boolean) ?? null;
  const link = (...kinds: readonly CompanyLink["kind"][]) => {
    const found = kinds.map((kind) => company?.links?.find((each) => each.kind === kind)).find(Boolean);
    return found ? { ...found, url: withoutSlash(found.url) } : null;
  };

  const support = folderFor("support") ?? own.find((team) => /^customer/i.test(team.name)) ?? null;
  const marketing = folderFor("megaphone");
  const help = link("help", "docs");
  const news = link("blog", "changelog");
  const brand = [company?.logo ? "logo" : null, company?.colors.length ? "colors" : null].filter(Boolean).join(" and ");
  const brandFolder = `${(company?.folder ?? "").replace(/^\//, "")}/brand`;
  const business = company ? FOR_THE_BUSINESS[company.businessType] : undefined;
  const website = company?.website ? withoutSlash(company.website) : null;

  const fitting: Array<FirstAsk | null> = [
    business ? { id: "business", kind: "page", title: business.title, prompt: business.prompt, team: folderFor(...business.icons) ?? general } : null,
    help || support
      ? {
          id: "help",
          kind: "page",
          title: "Write a help article",
          ...(help ? { why: help.kind === "docs" ? "For your docs" : "For your help center" } : null),
          prompt: help
            ? `Write a help article for our ${help.kind === "docs" ? "docs" : "help center"}. Read ${help.url} first, pick one thing customers need that's missing, and explain it step by step.`
            : "Write a help article on the first thing a new customer needs to do, step by step. Ask me if you're not sure what that is.",
          team: support ?? general,
        }
      : null,
    {
      id: "pitch",
      kind: "design",
      title: "Draw a one-page pitch",
      ...(brand ? { why: `With your ${brand}` } : null),
      prompt: [
        `Draw a one-page pitch for ${name}: what it does, who it's for and how to start.`,
        brand ? `Use the ${brand} in ${brandFolder}.` : "",
        website || company?.description ? "" : "Ask me what you need to know first.",
      ]
        .filter(Boolean)
        .join(" "),
      team: folderFor("megaphone", "chart", "design") ?? general,
    },
    news || marketing
      ? {
          id: "posts",
          kind: "sheet",
          title: "Plan a month of posts",
          ...(news ? { why: news.kind === "blog" ? "From your blog" : "From your What's new page" } : null),
          prompt: `Plan a month of posts for ${name} as a sheet: the week, the post and where it goes.${news ? ` Start from ${news.url}.` : ""}`,
          team: marketing ?? general,
        }
      : null,
    website
      ? {
          id: "website",
          kind: "page",
          title: "Three things to fix on our website",
          why: `From ${pageName(website)}`,
          prompt: `Read ${website} the way a new customer would, and write down the three things to fix first, and why.`,
          team: marketing ?? general,
        }
      : null,
    {
      id: "week",
      kind: "tasks",
      title: "Plan next week as tasks",
      prompt: "Ask me three short questions about what we need to get done next week, then make the tasks.",
      team: general,
    },
    {
      id: "how-we-work",
      kind: "page",
      title: "Write down how we work",
      prompt: "Ask me a few short questions about how we work, then write it up as a page the whole team can read.",
      team: general,
    },
  ];
  return firstThree(fitting.filter((ask) => ask !== null));
}

/** Two things for somebody who has just joined. The agent works with their access, so it tells them of nothing they can't open. */
export function joinedAsks(name: string): FirstAsk[] {
  return [
    {
      id: "around",
      kind: "folders",
      title: "Show me around",
      prompt: `Show me around ${name}: what is in the folders I can open, what changed lately, and what should I read first?`,
      team: null,
    },
    {
      id: "my-week",
      kind: "tasks",
      title: "Plan my week as tasks",
      prompt: "Ask me three short questions about what I want to get done this week, then make the tasks.",
      team: null,
    },
  ];
}

/** The first three that fit, in their order: one of each kind before a second of one kind. */
function firstThree(fitting: readonly FirstAsk[]): FirstAsk[] {
  const kinds = new Set<AskKind>();
  const firsts = fitting.filter(({ kind }) => !kinds.has(kind) && kinds.add(kind));
  return [...firsts, ...fitting.filter((ask) => !firsts.includes(ask))].slice(0, 3);
}

/** The company as the cards may speak of it: without a logo or colors that somebody has deleted since. */
export function brandStillThere<T extends AskCompany>(company: T, files: TreeState): T {
  const there = (path: string | null | undefined) => Boolean(path && nodeAtPath(files, path));
  const colors = ["tokens.json", "colors.md"].some((name) => there(`${company.folder}/brand/${name}`));
  return { ...company, logo: there(company.logo?.path) ? company.logo : null, colors: colors ? company.colors : [] };
}

/** This many letters at the start and the end tell a changed wording from another message. */
const IN_COMMON = 16;

/** Whether the words in the box are still what this card put there, also when they were changed a little. */
export function stillAsks({ prompt }: Pick<FirstAsk, "prompt">, words: string): boolean {
  const shorter = Math.min(prompt.length, words.length);
  let start = 0;
  while (start < shorter && prompt[start] === words[start]) start += 1;
  let end = 0;
  while (end < shorter - start && prompt.at(-1 - end) === words.at(-1 - end)) end += 1;
  return start + end >= IN_COMMON;
}
