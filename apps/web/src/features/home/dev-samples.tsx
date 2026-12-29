import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { teamPluginsQuery } from "@/features/plugins/api";
import { TeamspacePlugins } from "@/features/plugins/teamspace-plugins";
import type { TeamPlugins } from "@/features/plugins/types";

/*
 * Development only: a team folder's plugins with made-up data, for Home's gallery (`/dev/files-home`).
 * The screen itself reads the API.
 */

const person = (userId: string, name: string) => ({ userId, name });
const ALEX = person("1", "Alex Morgan");
const SAM = person("2", "Sam Taylor");
const DANA = person("3", "Dana Brooks");
const JORDAN = person("4", "Jordan Hayes");
const CASEY = person("5", "Casey Reed");
const eachPerson = { group: "email" as const, accounts: [], connectedBy: null, setBy: DANA, setAt: null, available: true, memberCount: 5 };

const SALES_PLUGINS: TeamPlugins = {
  teamId: "t-sales",
  memberCount: 5,
  canManage: true,
  plugins: [
    {
      ...eachPerson,
      provider: "hubspot",
      providerName: "HubSpot",
      group: "more",
      mode: "each_person",
      yourStatus: { status: "connected", accountId: "a", handle: "alex@acme.example" },
      connectedCount: 4,
      connectedMembers: [ALEX, SAM, DANA, JORDAN],
      rules: { reads: "allowed", changes: { ability: "change", label: "changes", rule: "ask" }, readOnly: false },
    },
    {
      ...eachPerson,
      provider: "gmail",
      providerName: "Gmail",
      mode: "each_person",
      yourStatus: { status: "not_connected", accountId: null, handle: null },
      connectedCount: 3,
      connectedMembers: [SAM, DANA, CASEY],
      rules: { reads: "allowed", changes: { ability: "send", label: "sending", rule: "ask" }, readOnly: false },
    },
    {
      ...eachPerson,
      provider: "google-analytics",
      providerName: "Google Analytics",
      group: "analytics",
      mode: "shared",
      yourStatus: null,
      connectedCount: null,
      connectedMembers: [],
      accounts: [{ id: "g", handle: "acme.example", status: "connected", folder: null, connectedBy: DANA }],
      connectedBy: DANA,
      rules: { reads: "allowed", changes: null, readOnly: true },
    },
  ],
  nudges: [{ provider: "gmail", providerName: "Gmail", teamId: "t-sales", teamName: "Sales" }],
};

/** The Sales plugins on the board, read from the query cache the section reads. */
export function TeamspacePluginsSample() {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  useState(() => queryClient.setQueryData(teamPluginsQuery(workspace.id, "t-sales").queryKey, SALES_PLUGINS));
  return (
    <div className="@container flex flex-col gap-11 p-10">
      <TeamspacePlugins teamId="t-sales" teamName="Sales" />
    </div>
  );
}
