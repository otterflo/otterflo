import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { queryKeys } from "@/lib/api/queries";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { lookupKeys } from "@/features/lookups/api";
import { OVERVIEW } from "@/features/lookups/__tests__/fixtures";
import { pluginKeys } from "../api";
import { AppPage } from "./app-page";
import { DiscoverPage } from "./discover-page";
import { CATALOG, CONNECTED, HUBSPOT_PAGE, HUBSPOT_REQUEST, PEOPLE, TEAMS } from "./fixtures";

/*
 * Development only (`/dev/discover?state=…`): Discover's boards on made-up data, one state a load,
 * for review and screenshots. `all` (P12; add `&category=sales_crm` or `&q=crm`), `connected`
 * (P15, `&tab=connected`), `app` (P13 as an owner), `app-member` (P13 as the member who asked,
 * declined) and `connect` (P14 over P13). Nothing here reaches the API until a button that saves is
 * pressed.
 */

const WORKSPACE_ID = "ws-gallery";

const active = (role: "owner" | "member", person: { userId: string; name: string }): ActiveWorkspace => ({
  me: { user: { id: person.userId, name: person.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: WORKSPACE_ID },
  workspace: { id: WORKSPACE_ID, name: "Acme Studio", slug: "acme", role },
});

export function DiscoverGallery() {
  const state = new URLSearchParams(window.location.search).get("state") ?? "all";
  const member = state === "app-member";
  const [queryClient] = useState(() => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchInterval: false } } });
    client.setQueryData(queryKeys.teams(WORKSPACE_ID), TEAMS);
    client.setQueryData(pluginKeys.catalog(WORKSPACE_ID), CATALOG);
    client.setQueryData(pluginKeys.connected(WORKSPACE_ID), CONNECTED);
    client.setQueryData(pluginKeys.list(WORKSPACE_ID), []);
    client.setQueryData(pluginKeys.nudges(WORKSPACE_ID), []);
    client.setQueryData(lookupKeys.overview(WORKSPACE_ID), OVERVIEW);
    const declined = { ...HUBSPOT_REQUEST, declinedAt: new Date().toISOString(), declinedBy: PEOPLE.alex };
    client.setQueryData(pluginKeys.app(WORKSPACE_ID, "hubspot"), member ? { ...HUBSPOT_PAGE, requests: [declined] } : HUBSPOT_PAGE);
    return client;
  });
  const page = state.startsWith("app") || state === "connect" ? <AppPage provider="hubspot" /> : <DiscoverPage />;
  return (
    <QueryClientProvider client={queryClient}>
      <ActiveWorkspaceContext value={member ? active("member", PEOPLE.sam) : active("owner", PEOPLE.alex)}>
        <div data-shot="page" className="flex h-svh min-h-0 flex-col bg-background">
          {page}
        </div>
      </ActiveWorkspaceContext>
    </QueryClientProvider>
  );
}
