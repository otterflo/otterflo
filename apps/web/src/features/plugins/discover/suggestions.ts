import type { Role } from "../format";
import { askedPlace, type EntryOffer, entryOffer } from "../home";
import { nudgeWords } from "../teamspace";
import type { AskedProvider, CatalogEntry, PluginCatalog, TeamPluginNudge } from "../types";

/** Something worth connecting now, and who says so. */
export interface Suggestion {
  /** What "Not now" hides it by (../nudges.ts). */
  teamId: string;
  provider: string;
  entry: CatalogEntry;
  title: string;
  note: string | null;
  /** A team folder uses it each person's way, so what is missing is this person's own account. */
  own: boolean;
  act: { kind: "connect" | "ask" | "link"; label: string };
}

const LABEL: Record<"connect" | "ask" | "link", string> = { connect: "Connect", ask: "Ask for it", link: "Link this server" };

/** In a nudge's place where agents asked for an app: they asked for the workspace, not for one team folder. */
export const ASKED = "asked";

const canAct = (offer: EntryOffer): offer is Extract<EntryOffer, { kind: "connect" | "ask" | "link" }> => offer.kind === "connect" || offer.kind === "ask" || offer.kind === "link";

/**
 * What stands above the apps: the ones a team folder of this person's uses and they haven't signed in to,
 * then what agents asked for and nobody has connected. An app is named once.
 */
export function suggestions({ nudges, asked, catalog, role, viewerId }: { nudges: readonly TeamPluginNudge[]; asked: readonly AskedProvider[]; catalog: PluginCatalog; role: Role; viewerId: string }): Suggestion[] {
  const entries = new Map(catalog.entries.map((entry) => [entry.provider, entry]));
  const named = new Set<string>();
  const found: Suggestion[] = [];
  for (const nudge of nudges) {
    const entry = entries.get(nudge.provider);
    if (!entry || entry.allowed === false || (named.has(nudge.provider) && !nudge.reminder)) continue;
    named.add(nudge.provider);
    const { title, body } = nudgeWords(nudge);
    found.push({ teamId: nudge.teamId, provider: nudge.provider, entry, title, note: body, own: true, act: { kind: "connect", label: nudge.reminder ? "Sign in again" : LABEL.connect } });
  }
  for (const row of asked) {
    const entry = entries.get(row.provider);
    if (!entry || named.has(row.provider) || entry.connected > 0 || entry.requested?.mine) continue;
    const offer = entryOffer(entry, role, catalog.cloud);
    if (!canAct(offer)) continue;
    named.add(row.provider);
    found.push({
      teamId: ASKED,
      provider: row.provider,
      entry,
      title: row.runs === 1 ? `An agent asked for ${row.providerName}` : `Your agents asked for ${row.providerName} ${row.runs.toLocaleString("en-US")} times`,
      note: askedPlace(row, viewerId),
      own: false,
      act: { kind: offer.kind, label: LABEL[offer.kind] },
    });
  }
  return found;
}
