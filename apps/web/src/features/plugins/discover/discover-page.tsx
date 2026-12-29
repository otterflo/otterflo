import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { PageBody } from "@otterflo/ui/components/page-body";
import { Crumbs, HeaderButton } from "@otterflo/ui/components/page-header";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { Segmented } from "@otterflo/ui/components/segmented";
import { Add01Icon, HugeiconsIcon, MailSend01Icon, SecurityCheckIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { usePageAbout } from "@/features/chats/beside/about";
import { CloudBanners } from "@/features/cloud/banners";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { menuIcon } from "@/features/icons/drawings";
import { useFind } from "@/features/tools/use-find";
import { PageTop } from "@/shell/page-top";
import { catalogQuery } from "../api";
import { connectedCount } from "../connected";
import { ConnectedList, ConnectedLoading } from "../connected-list";
import { usePluginTeams } from "../side-panel";
import { useConnected } from "../use-connected";
import { AllApps } from "./all-apps";
import { categoryInfo, categoryRows, type DiscoverCategory, discoverApps } from "./marketplace";
import { FindField } from "./page-bits";
import { RequestAppDialog } from "./request-app-dialog";
import { type DiscoverSearch, discoverAt } from "./routes";

/**
 * Plugins: every app there is (./all-apps.tsx), and what is connected (../connected-list.tsx), all of it
 * or one team folder's (`?team=`). One search field looks through whichever shows.
 */
export function DiscoverPage() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as DiscoverSearch;
  const catalog = useQuery(catalogQuery(workspace.id)).data;
  const { items, complete, failed, retry } = useConnected();
  const { team } = usePluginTeams();
  const connected = search.tab === "connected";
  const category = search.category ?? "all";
  const [requesting, setRequesting] = useState(false);
  // A list is about no one thing. A new chat beside it works in the folder it shows.
  usePageAbout(null, team?.rootId);

  // Asking for an app that isn't in the catalog goes to the people who make Otterflo: on otterflo.com only.
  const request = catalog?.cloud.mode === "hosted" ? () => setRequesting(true) : null;
  const apps = catalog ? `${catalog.entries.length.toLocaleString("en-US")} apps` : null;
  const go = (next: Partial<DiscoverSearch>) => void navigate({ ...discoverAt.discover(), search: (previous: DiscoverSearch) => ({ ...previous, ...next }), replace: true });
  const [query, setQuery] = useFind(search.q, (text) => go({ q: text || undefined }));
  const clear = () => setQuery("");
  const found = catalog ? discoverApps(catalog.entries, { category: "all", query, sort: "name" }) : [];

  return (
    <ShortcutScope page className="flex min-h-0 flex-1 flex-col bg-background">
      <PageTop actions={<PageMenu onRequest={request} />}>
        <Crumbs
          items={[
            { icon: <ColorIcon name={menuIcon("plugins")} />, label: "Plugins", render: team ? <Link {...discoverAt.discover()} search={{ tab: "connected" }} /> : undefined },
            ...(team ? [{ icon: <TeamFolderSquare team={team} size={16} />, label: team.name }] : []),
          ]}
        />
      </PageTop>
      <PageBody width="list">
        <PageTitle count={connected ? (items && complete ? connectedCount(items, team?.id ?? null) : null) : apps}>{team ? `Connected in ${team.name}` : "Plugins"}</PageTitle>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-4">
          <Segmented
            label="What shows"
            value={connected ? "connected" : "all"}
            onChange={(next) => go({ tab: next === "connected" ? "connected" : undefined, team: undefined })}
            items={[
              { value: "all", label: "All" },
              { value: "connected", label: "Connected" },
            ]}
          />
          <FindField label={connected ? "Search what is connected" : "Search apps"} placeholder={connected ? "Search connected" : apps ? `Search ${apps}` : "Search apps"} value={query} onChange={setQuery} />
          {connected || !catalog ? null : <CategoryChoice value={category} rows={categoryRows(found, category)} onChange={(next) => go({ category: next === "all" ? undefined : next })} />}
        </div>
        {/* Notices about Otterflo Cloud, when there are any. */}
        <div className="pt-4 empty:hidden">
          <CloudBanners place="plugins" />
        </div>
        {!connected ? (
          <AllApps query={query} category={category} onCategory={(next) => go({ category: next === "all" ? undefined : next })} onClearQuery={clear} onRequest={request} />
        ) : failed ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 pt-8 text-sm text-muted-foreground">
            Can’t load what’s connected.
            <Button size="sm" variant="outline" onClick={retry}>
              Try again
            </Button>
          </div>
        ) : items ? (
          <ConnectedList items={items} team={team} query={query} onClearQuery={clear} />
        ) : (
          <ConnectedLoading />
        )}
      </PageBody>
      <RequestAppDialog open={requesting} onClose={() => setRequesting(false)} />
    </ShortcutScope>
  );
}

/** What kind of app: one control for every width, with how many of each there are. */
function CategoryChoice({ value, rows, onChange }: { value: DiscoverCategory; rows: ReturnType<typeof categoryRows>; onChange: (next: DiscoverCategory) => void }) {
  const { title } = categoryInfo(value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<ChoiceButton aria-label={`Category: ${value === "all" ? "all of them" : title}`} />}>{title}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuRadioGroup value={value} onValueChange={(next: DiscoverCategory) => onChange(next)}>
          {rows.map((row) => (
            <DropdownMenuRadioItem key={row.id} value={row.id} label={row.title} closeOnClick>
              <span className="min-w-0 flex-1 truncate">{row.title}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{row.count.toLocaleString("en-US")}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** ···: what else can be added here, and the rules for all of it. */
function PageMenu({ onRequest }: { onRequest: (() => void) | null }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<HeaderButton label="More" />} />
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={() => void navigate(at.newCustomPlugin())}>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
          Add a custom plugin
        </DropdownMenuItem>
        {onRequest ? (
          <DropdownMenuItem onClick={onRequest}>
            <HugeiconsIcon icon={MailSend01Icon} strokeWidth={1.5} />
            Request an app
          </DropdownMenuItem>
        ) : null}
        {workspace.role === "member" ? null : (
          <DropdownMenuItem onClick={() => void navigate(discoverAt.policy())}>
            <HugeiconsIcon icon={SecurityCheckIcon} strokeWidth={1.5} />
            Workspace policy
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
