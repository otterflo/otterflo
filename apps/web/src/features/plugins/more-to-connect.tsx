import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { ConnectCard, ConnectCards } from "@otterflo/ui/components/connect-card";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { catalogQuery } from "./api";
import { appSummary, discoverApps, entryCategory } from "./discover/marketplace";
import { discoverAt } from "./discover/routes";
import type { Role } from "./format";
import { entryOffer } from "./home";
import { ProviderTile } from "./provider-tile";
import type { CatalogEntry, PluginCatalog } from "./types";

/**
 * Three apps nobody here has connected and this person can connect or ask for: what is popular here, then
 * those of a kind nobody has yet. With Gmail connected, somewhere for files helps more than another mailbox.
 */
export function nextApps(catalog: PluginCatalog, role: Role): CatalogEntry[] {
  const have = new Set(catalog.entries.filter((entry) => entry.connected > 0).map(entryCategory));
  const isNew = (entry: CatalogEntry) => Boolean(catalog.popular?.includes(entry.provider)) || !have.has(entryCategory(entry));
  return discoverApps(catalog.entries, { category: "all", query: "", sort: "popular", popular: catalog.popular })
    .filter((entry) => entry.connected === 0 && entry.allowed !== false && ["connect", "ask"].includes(entryOffer(entry, role, catalog.cloud).kind))
    .sort((a, b) => Number(isNew(b)) - Number(isNew(a)))
    .slice(0, 3);
}

/** At the end of an account's page: what else there is to connect. Nothing where that is nothing. */
export function MoreToConnect({ className }: { className?: string }) {
  const { workspace } = useActiveWorkspace();
  const title = useId();
  const catalog = useQuery(catalogQuery(workspace.id)).data;
  const apps = catalog ? nextApps(catalog, workspace.role) : [];
  if (apps.length === 0) return null;
  return (
    <section aria-labelledby={title} className={className}>
      <SectionTitle id={title} className="mb-1.5" action={<Link {...at.plugins()}>See all</Link>}>
        More to connect
      </SectionTitle>
      <ConnectCards>
        {apps.map((entry) => (
          <ConnectCard
            key={entry.provider}
            picture={<ProviderTile provider={entry.provider} name={entry.name} group={entry.group} size={34} />}
            name={entry.name}
            line={appSummary(entry)}
            render={<Link {...discoverAt.app(entry.provider)} />}
          />
        ))}
      </ConnectCards>
    </section>
  );
}
