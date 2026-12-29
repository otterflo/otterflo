import { useState, type ReactNode } from "react";
import { desktopAppOffer } from "@/features/desktop/mac-app";
import type { CatalogEntry, PluginCatalog } from "@/features/plugins/types";
import type { Member, Team } from "@/lib/api/types";
import type { AskBrand } from "./ask-pictures";
import { firstAsks, joinedAsks, type FirstAsk } from "./first-asks";
import { FirstThingsView } from "./first-things";
import { SetupListView } from "./setup-list";
import { setupItems } from "./setup-rows";
import type { OnboardingState } from "./types";

/*
 * Development only (Home's gallery, `/dev/files-home`): a new company's first day, the same where
 * nothing was found and no model works, and somebody's who has just joined. A card can be chosen.
 */

export type FirstDaySample = "company" | "bare" | "joined";

const PURPLE = { ground: "#6D48D6", pale: "#D3C8F3", sun: "#F6C453" };
const LOGO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M32 10L54 52H42L32 31L22 52H10Z" fill="#fff"/></svg>')}`;

const COMPANY: OnboardingState["company"] = {
  name: "Acme Software",
  shortName: "Acme",
  domain: "acme.example",
  website: "https://acme.example/",
  description: "Keeps all your customers in one place.",
  businessType: "software",
  colors: [PURPLE.ground, PURPLE.pale, PURPLE.sun],
  logo: { url: LOGO, path: "/General/Company/brand/logo.png" },
  tools: [],
  links: [
    { kind: "help", url: "https://help.acme.example/" },
    { kind: "changelog", url: "https://acme.example/whats-new" },
  ],
  enrichment: null,
  blank: false,
  lookupId: "lookup-1",
  folder: "/General/Company",
  files: ["/General/Company/company.md"],
};
const BARE: OnboardingState["company"] = { ...COMPANY, website: null, description: null, businessType: "other", colors: [], logo: null, links: [], blank: true };

const setupOf = (company: OnboardingState["company"], more: Partial<OnboardingState> = {}): OnboardingState => ({
  workspaceId: "ws-gallery",
  step: "finished",
  steps: { company: "done", teams: "done", people: "done", tools: "skipped" },
  company,
  knowledge: { status: "finished", runId: "run-1", chatId: "chat-1" },
  teams: { created: [] },
  people: { domain: "acme.example", domainJoin: false },
  tools: { detected: [], sourceId: null, uploads: null },
  firstResult: { status: "skipped", runId: null, chatId: null, reason: null },
  model: { usable: true },
  timer: { signedUpAt: "2026-12-28T08:40:00.000Z", firstAnswerAt: null, seconds: null },
  createdAt: "2026-12-28T08:41:00.000Z",
  finishedAt: "2026-12-28T08:43:00.000Z",
  ...more,
});

const app = (provider: string, name: string, kind: CatalogEntry["kind"] = "account"): CatalogEntry => ({ kind, provider, name, group: "more", via: "cloud", available: true, reason: null, authMethods: [kind === "github" ? "install" : "oauth"], connected: 0 });
const CATALOG: PluginCatalog = { cloud: { mode: "hosted", ready: true, canLink: false }, entries: [app("github", "GitHub", "github"), app("slack", "Slack"), app("gmail", "Gmail"), app("hubspot", "HubSpot")] };
const person = (name: string): Member => ({ userId: name, name, email: "", image: null, role: "member" });
const PEOPLE = ["Alex Morgan", "Jordan Hayes", "Riley Moore", "Casey Reed", "Quinn Foster", "Avery Cole"].map(person);
const OFFER = desktopAppOffer({}, false, "macos", null);

function Things({ asks, brand, teams, needsModel }: { asks: readonly FirstAsk[]; brand: AskBrand; teams: readonly Team[]; needsModel?: boolean }) {
  const [chosen, choose] = useState(asks[0]!.id);
  const [replaced, setReplaced] = useState(false);
  return (
    <FirstThingsView
      asks={asks}
      brand={brand}
      teams={teams}
      needsModel={needsModel}
      chosen={chosen}
      onChoose={(ask) => {
        choose(ask.id);
        setReplaced(true);
      }}
      onUndo={
        replaced
          ? () => {
              choose(asks[0]!.id);
              setReplaced(false);
            }
          : null
      }
    />
  );
}

function List({ setup, members, brought = false }: { setup: OnboardingState; members: readonly Member[]; brought?: boolean }) {
  const items = setupItems({ role: "owner", me: "Alex Morgan", setup, resumes: false, catalog: CATALOG, members, invitations: [], brought });
  return <SetupListView items={items} offer={OFFER} onInvite={() => undefined} onFiles={() => undefined} onWrite={() => undefined} />;
}

/** What Home gets on such a day, and the words in its box. */
export function firstDaySample(kind: FirstDaySample, name: string, teams: readonly Team[]): { words: string; firstThings: ReactNode; setup: ReactNode; isNew: boolean } {
  const company = kind === "company" ? COMPANY : BARE;
  const asks = kind === "joined" ? joinedAsks(name) : firstAsks(name, company, teams);
  return {
    words: asks[0]!.prompt,
    firstThings: <Things asks={asks} brand={{ name, logoUrl: company.logo?.url ?? null, colors: company.colors }} teams={teams} needsModel={kind === "bare"} />,
    setup: kind === "company" ? <List setup={setupOf(company)} members={PEOPLE} /> : kind === "bare" ? <List setup={setupOf(company, { model: { usable: false } })} members={[]} /> : null,
    isNew: kind !== "joined",
  };
}
