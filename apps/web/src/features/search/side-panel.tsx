import { Link, useSearch } from "@tanstack/react-router";
import {
  SidebarContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTitle,
} from "@otterflo/ui/components/sidebar";
import { Clock01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { SEARCH_KINDS, type SearchKind } from "./api";
import { KIND_ICONS } from "./kind-icon";
import { useRecentSearches } from "./recent";
import { KIND_LABELS, type SearchAddress } from "./search-state";
import { TeamGrid, useSearchTeams } from "./teams";

/*
 * Search's side panel (W45): what to look for (Everything, Files, Chats, Tasks), where (all the
 * person's teams or one of them), and their recent searches on this device. Each row keeps the
 * rest of the address. The API counts nothing, so neither do these rows.
 */
export function SearchSidePanel() {
  const address = useSearch({ strict: false }) as SearchAddress;
  const { workspace } = useActiveWorkspace();
  const { teams } = useSearchTeams();
  const recent = useRecentSearches(workspace.id);

  const kindRow = (kind: SearchKind | undefined) => (
    <SidebarMenuItem key={kind ?? "all"}>
      <SidebarMenuButton
        isActive={address.kind === kind}
        render={<Link {...at.search()} search={{ q: address.q, team: address.team, kind }} />}
      >
        <HugeiconsIcon icon={KIND_ICONS[kind ?? "all"]} strokeWidth={1.5} />
        <span className="min-w-0 flex-1 truncate">{kind ? KIND_LABELS[kind] : "Everything"}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );

  return (
    <>
      <SidebarHeader>
        <SidebarTitle>Search</SidebarTitle>
      </SidebarHeader>
      <SidebarContent className="px-2 pb-2">
        <SidebarGroupLabel>Kind</SidebarGroupLabel>
        <SidebarMenu aria-label="Kind">
          {kindRow(undefined)}
          {SEARCH_KINDS.map((kind) => kindRow(kind))}
        </SidebarMenu>

        {teams.length > 0 ? (
          <>
            <SidebarGroupLabel>Team</SidebarGroupLabel>
            <SidebarMenu aria-label="Team">
              <SidebarMenuItem>
                <SidebarMenuButton isActive={!address.team} render={<Link {...at.search()} search={{ q: address.q, kind: address.kind }} />}>
                  <TeamGrid teams={teams} />
                  <span className="min-w-0 flex-1 truncate">All your teams</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              {teams.map((team) => (
                <SidebarMenuItem key={team.id}>
                  <SidebarMenuButton
                    isActive={address.team === team.id}
                    render={<Link {...at.search()} search={{ q: address.q, kind: address.kind, team: team.id }} />}
                  >
                    <TeamFolderSquare team={team} size={16} />
                    <span className="min-w-0 flex-1 truncate">{team.name}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </>
        ) : null}

        {recent.length > 0 ? (
          <>
            <SidebarGroupLabel>Recent</SidebarGroupLabel>
            <SidebarMenu aria-label="Recent searches">
              {recent.map((query) => (
                <SidebarMenuItem key={query}>
                  <SidebarMenuButton render={<Link {...at.search()} search={{ q: query, kind: address.kind, team: address.team }} />}>
                    <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} className="size-3.5 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{query}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </>
        ) : null}
      </SidebarContent>
    </>
  );
}
