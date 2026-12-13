import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { teamPluginsQuery } from "@/features/plugins/api";
import { TeamspacePlugins } from "@/features/plugins/teamspace-plugins";
import type { TeamPlugins } from "@/features/plugins/types";
import type { InboxItem } from "@/features/inbox/use-inbox";
import { AskHero, DAWN_HERO_HEIGHT, GreetingTitle } from "./hero";
import { TeamspacesSection } from "./teamspaces-section";
import { WaitingSection } from "./waiting-section";
import { waitingCards } from "./waiting";
import { greetingLine, greetingParts } from "./words";

/*
 * Development only: Home's top half and a teamspace's plugins with made-up data, for the Files Home
 * gallery (`/dev/files-home`). The screens themselves read the API.
 */

const team = (id: string, name: string, color: Team["color"], icon: string): Team => ({ id: `t-${id}`, name, key: name.slice(0, 3).toUpperCase(), color, icon, rootId: id, isGeneral: false, memberCount: 4, isMember: true });
const HEARTH = team("r-hearth", "Hearth & Co.", "red", "design");
const FERNWAY = team("r-fern", "Fernway", "orange", "megaphone");
const COPPER = team("r-copper", "Coppervale", "magenta", "chart");
const STUDIO = team("r-studio", "Studio", "indigo", "people");

const ITEMS: InboxItem[] = [
  {
    kind: "review",
    key: "review:run-1",
    at: new Date(Date.now() - 2 * 60_000).toISOString(),
    agentId: "otterflo",
    agentName: "Otterflo",
    agent: { id: "otterflo" },
    review: { runId: "run-1", kind: "chat", taskId: "HEA-4", chatId: null, path: null, agent: { id: "otterflo", name: "Otterflo" }, status: "finished", finishedAt: null, files: 6, kept: 0, rewound: 0, lines: null, doneAt: null, reviewedAt: null, handledAt: null, routine: null },
    context: { id: "HEA-4", title: "the new Social posts" },
  },
  {
    kind: "approval",
    key: "approval:a1",
    at: new Date(Date.now() - 12 * 60_000).toISOString(),
    agentId: "otterflo",
    agentName: "Otterflo",
    agent: { id: "otterflo" },
    approval: {
      id: "a1",
      runId: "run-2",
      tool: "send",
      title: "Send the Fernway launch email",
      details: "To 1,240 subscribers, Thursday at 9 AM.",
      input: {},
      requestedFor: { userId: "u-alex", name: "Alex Morgan" },
      createdAt: new Date().toISOString(),
      status: "pending",
      decision: null,
      message: null,
      decidedAt: null,
      expiresAt: null,
      run: { kind: "task", chatId: null, taskId: "FER-2", agent: { id: "otterflo", name: "Otterflo" } },
    },
    context: { id: "FER-2", title: "Spring launch" },
  },
];

export function HomeTopSample() {
  const now = new Date(2026, 11, 8, 9, 15);
  const { cards, total } = waitingCards({ inbox: ITEMS, instructions: [], otherCount: 1 });
  const project = (name: string) => ({ nodeId: name, name, path: `/x/Projects/${name}`, rootId: "x", progress: null, project: null });
  return (
    <>
      <AskHero
        className={DAWN_HERO_HEIGHT}
        dawn
        title={<GreetingTitle {...greetingParts(now, "Alex Morgan")} />}
        line={greetingLine({ waiting: total, finished: { agent: "Otterflo", what: "the changes in Holiday drop" } })}
        placeholder="What do you want to get done?"
        workspaceName="Acme Studio"
        teams={[HEARTH, FERNWAY, COPPER, STUDIO]}
        suggestions={[
          { text: "Summarize the week for Hearth & Co.", scope: null },
          { text: "Turn Sam's comments into to-dos", scope: null },
          { text: "Draft the Fernway launch email", scope: null },
        ]}
        start={{ lead: "Or start a", folderId: null }}
        uploadFolderId={null}
      />
      <WaitingSection cards={cards} total={total} now={new Date()} />
      <TeamspacesSection
        cards={[
          { team: HEARTH, project: project("Holiday drop"), status: "4 updates today", lastAt: null },
          { team: FERNWAY, project: project("Spring launch"), status: "Waiting on your OK", lastAt: null },
          { team: COPPER, project: project("Website refresh"), status: "6 comments from Sam", lastAt: null },
          { team: STUDIO, project: project("Weekly client report"), status: "Last change 2h ago", lastAt: null },
        ]}
      />
    </>
  );
}

const person = (userId: string, name: string) => ({ userId, name });
const ALEX = person("1", "Alex Morgan");
const SAM = person("2", "Sam Taylor");
const DANA = person("3", "Dana Brooks");
const JORDAN = person("4", "Jordan Carter");
const CASEY = person("5", "Casey Foster");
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
