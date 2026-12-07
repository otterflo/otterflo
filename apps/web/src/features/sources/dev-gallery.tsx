import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { queryKeys } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { cloudKeys } from "@/features/cloud/api";
import { runnerKeys } from "@/features/runners/api";
import type { Runner } from "@/features/runners/types";
import { ConnectSourcePage } from "./connect-page";

/*
 * Development only (`/dev/connect-postgres?state=…`): Connect Postgres with made-up teams, runners
 * and server, one state a load, for review and screenshots. `hosted` (no runner yet: the install
 * comes first), `hosted-runner` (a runner connected), `self-hosted` (two runners, W104 as it was)
 * and `self-hosted-none` (no runner: the connection string alone). Nothing here reaches the API
 * until a button that saves is pressed.
 */

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-gallery" },
  workspace: { id: "ws-gallery", name: "Acme", slug: "acme", role: "owner" },
};

const team = (id: string, name: string, color: Team["color"], icon: string, isGeneral = false): Team => ({ id, name, key: name.slice(0, 3).toUpperCase(), color, icon, rootId: `r-${id}`, isGeneral, memberCount: 4, isMember: true });
const TEAMS = [team("general", "General", "saffron", "home", true), team("data", "Customer data", "indigo", "database"), team("finance", "Finance", "orange", "wallet")];

const runner = (id: string, name: string): Runner => ({
  id,
  workspaceId: "ws-gallery",
  name,
  tokenStart: "ofrn_abc1234",
  status: "online",
  lastSeenAt: new Date().toISOString(),
  version: "0.20.0",
  serves: { agents: [], models: [], sandbox: true, sources: [] },
  activeRuns: 0,
  createdBy: { userId: "u-alex", name: "Alex Morgan" },
  createdAt: new Date().toISOString(),
  kind: "workspace",
});

const STATES: Record<string, { mode: "hosted" | "self_hosted"; runners: Runner[] }> = {
  hosted: { mode: "hosted", runners: [] },
  "hosted-runner": { mode: "hosted", runners: [runner("rn-1", "db-box")] },
  "self-hosted": { mode: "self_hosted", runners: [runner("rn-1", "db-box"), runner("rn-2", "Studio Mac mini")] },
  "self-hosted-none": { mode: "self_hosted", runners: [] },
};

export function ConnectPostgresGallery() {
  const state = STATES[new URLSearchParams(window.location.search).get("state") ?? "hosted"] ?? STATES.hosted!;
  const [queryClient] = useState(() => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchInterval: false } } });
    client.setQueryData(queryKeys.teams("ws-gallery"), TEAMS);
    client.setQueryData(cloudKeys.link, { mode: state.mode, status: state.mode === "hosted" ? "linked" : "unlinked", services: {}, limits: [] });
    client.setQueryData(runnerKeys.all("ws-gallery"), state.runners);
    return client;
  });
  return (
    <QueryClientProvider client={queryClient}>
      <ActiveWorkspaceContext value={ACTIVE}>
        <div data-shot="page" className="flex min-h-svh flex-col bg-background">
          <ConnectSourcePage />
        </div>
      </ActiveWorkspaceContext>
    </QueryClientProvider>
  );
}
