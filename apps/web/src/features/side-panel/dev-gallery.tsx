import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { PanelHeading, PanelRow } from "@otterflo/ui/components/panel-row";
import { TeamBoxRow } from "@otterflo/ui/components/team-box";
import { TreeRow } from "@otterflo/ui/components/tree";
import { Clock01Icon } from "@otterflo/ui/lib/icons";
import { membersQuery } from "@/features/chats/api";
import { chatWorkQuery, type ChatAbout, type ChatWork } from "@/features/chats/chat-work";
import { FileIcon, FolderIcon, TeamFolderSquare } from "@/features/files/file-icon";
import type { IconTeam } from "@/features/icons/team-look";
import { runningQuery, type ActiveRunEntry } from "@/features/runs/api";
import { teamsQuery } from "@/lib/api/queries";
import type { Chat, Member, Team } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { WorkspaceRuntimeProvider } from "@/shell/runtime/workspace-runtime";
import { BoardPair, Specimen } from "@/routes/dev/gallery-kit";
import { NewRow, PinnedRow, PinnedRows } from "./activity-side-panel";
import { ChatRow } from "./chat-row";
import { ChatRows } from "./chat-rows";
import { SeeAllChats } from "./chats-section";
import { PanelError, PanelLoading, PanelNote, TeamBoxesLoading } from "./panel-state";
import { TeamRowsBox } from "./team-box";
import { useTeamFilter } from "./team-filter";
import { TeamFolders } from "./team-folders";

/*
 * Development only (`/dev/side-panel`, registered only in dev builds): the rows of the side panel on
 * made-up data, light and dark. Chats say everything they can say, at the widths where something goes.
 * Team folders are a filter in each of its forms, and its links work: the address says which one is on.
 */

const NOW = new Date();
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const WORKSPACE_ID = "ws-panel-gallery";

const member = (id: string, name: string): Member => ({ userId: id, name, email: `${name.split(" ")[0]!.toLowerCase()}@acme.example`, image: null, role: "member" });
const MEMBERS = [member("alex", "Alex Morgan"), member("riley", "Riley Moore"), member("quinn", "Quinn Foster"), member("sam", "Sam Taylor")];
const ACTIVE: ActiveWorkspace = {
  me: { user: { id: "alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: WORKSPACE_ID },
  workspace: { id: WORKSPACE_ID, name: "Acme", slug: "acme", role: "member" },
};

const team = (id: string, name: string, icon: string, more: Partial<Team> = {}): Team => ({ id, name, key: name.slice(0, 3).toUpperCase(), color: "indigo", icon, rootId: `root-${id}`, isGeneral: false, memberCount: 4, isMember: true, ...more });
const TEAMS = [
  team("general", "General", "home", { isGeneral: true }),
  team("sales", "Sales", "chart"),
  team("success", "Customer Success", "support"),
  team("dev", "Development", "code"),
  team("marketing", "Marketing", "megaphone"),
];

const CHATS: Chat[] = [];
const WORK: Record<string, ChatWork> = {};
const RUNS: ActiveRunEntry[] = [];
const about = (kind: ChatAbout["kind"], name: string, teamId: string | null): ChatAbout => ({ kind, name, path: `/${teamId}/${name}`, nodeId: null, teamId, mountId: kind === "repo" ? "m1" : null, branch: null });

/** One chat of the list, what it is about, and the run that works in it. */
function chat(title: string, minutes: number, { work, run, ...more }: Partial<Chat> & { work?: Partial<ChatWork>; run?: Partial<ActiveRunEntry>; lead?: unknown } = {}): Chat {
  const id = `chat-${CHATS.length}`;
  const made: Chat = { id, workspaceId: WORKSPACE_ID, title, createdBy: "alex", access: "owner", createdAt: ago(9000), updatedAt: ago(minutes), ...more };
  CHATS.push(made);
  if (work) WORK[id] = { chatId: id, about: null, changes: null, pullRequest: null, ...work };
  if (run) {
    RUNS.push({
      id: `run-${id}`,
      kind: "chat",
      title,
      target: { chatId: id },
      status: "running",
      waiting: null,
      currentStep: null,
      place: { kind: "cloud", name: "Otterflo Cloud" },
      startedAt: ago(minutes),
      costUsd: null,
      agent: { id: "otterflo", name: "Otterflo" },
      startedBy: { userId: "alex", name: "Alex Morgan" },
      canStop: true,
      helpers: null,
      ...run,
    });
  }
  return made;
}

const WAITS: Partial<ActiveRunEntry> = { status: "waiting_approval", waiting: { kind: "approval", label: "Delete 3 rows" } };
const RILEY = { userId: "riley", name: "Riley Moore" };
const LAST = (authorName: string, text: string, authorId: string | null = "riley") => ({ authorId, authorName, text, at: ago(4) });

const EVERY_LINE = [
  chat("What we ship in January", 200, { pinned: true, work: { about: about("file", "January plan.md", "general") } }),
  chat("Invite emails bounce", 1, { work: { about: about("repo", "web", "dev"), changes: { added: 40, removed: 3, files: 2 } }, run: {} }),
  chat("Remove the old export", 6, { work: { about: about("repo", "web", "dev"), changes: { added: 2, removed: 880, files: 12 } }, run: WAITS }),
  chat("Refund for order 1182", 9, { access: "reply", memberCount: 2, createdBy: "riley", work: { about: about("team", "Customer Success", "success") }, run: { ...WAITS, waiting: null, startedBy: RILEY } }),
  chat("Clean up the list", 12, { work: { about: about("file", "customers.csv", "sales") }, run: { status: "queued" } }),
  chat("Fix the signup page", 24, { work: { about: about("repo", "web", "dev"), changes: { added: 38, removed: 12, files: 4 } } }),
  chat("Exports lose notes", 70, { work: { about: about("repo", "api", "dev"), changes: { added: 9, removed: 0, files: 1 }, pullRequest: { number: 214, title: "Keep notes", state: "merged", draft: false, url: "https://github.com/acme/api/pull/214" } } }),
  chat("Every screen in one file", 90, { work: { about: about("project", "Phone app", "marketing"), changes: { added: 12_345, removed: 6_789, files: 210 } } }),
  chat("New photos for the shop", 95, { work: { about: about("project", "Holiday drop", "marketing"), changes: { added: null, removed: null, files: 14 } } }),
  chat("A line that came and went", 96, { work: { about: about("file", "notes.md", "general"), changes: { added: 0, removed: 0, files: 1 } } }),
  chat("Launch week", 100, { lead: { plan: null, going: 2, total: 5, needsYou: 0 }, work: { about: about("project", "Launch", "marketing") } }),
  chat("Names for the new plan", 130),
  chat("Everything the board asked about last month, with the numbers, the names and what we said then", 1500, { work: { about: about("file", "Answers to every question of the board meeting.md", "general"), changes: { added: 210, removed: 4, files: 1 } } }),
  chat("مراجعة صفحة الأسعار", 3000, { work: { about: about("file", "الأسعار.md", "sales"), changes: { added: 8, removed: 2, files: 1 } } }),
  chat("価格ページの見直し", 21_000, { work: { about: about("file", "価格.md", "sales") } }),
  chat("My own notes", 40_000, { work: { about: about("file", "Notes.md", null), changes: { added: 6, removed: 0, files: 1 } } }),
];

const WITH_PEOPLE = [
  chat("Holiday post", 4, { memberCount: 2, work: { about: about("file", "holiday.md", "marketing"), changes: { added: 12, removed: 1, files: 1 }, lastMessage: LAST("Riley Moore", "I like the second one better, it says what it costs") } }),
  chat("Weekly numbers", 30, { access: "reply", createdBy: "quinn", memberCount: 3, work: { about: about("file", "numbers.xlsx", "sales"), lastMessage: LAST("Quinn Foster", "Done", "quinn") }, run: WAITS }),
  chat("Old price list", 44, { memberCount: 1, work: { lastMessage: LAST("Drew Ellis", "Here is what we had in March", null) } }),
  chat("My answer came last", 50, { memberCount: 1, work: { about: about("file", "answer.md", "general"), lastMessage: LAST("Alex Morgan", "Thanks", "alex") } }),
];

const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchInterval: false } } });
client.setQueryData(chatWorkQuery(WORKSPACE_ID).queryKey, WORK);
client.setQueryData(runningQuery(WORKSPACE_ID).queryKey, RUNS);
client.setQueryData(teamsQuery(WORKSPACE_ID).queryKey, TEAMS);
client.setQueryData(membersQuery(WORKSPACE_ID).queryKey, MEMBERS);

/** A side panel's column: its rows measure it. */
function Panel({ width = 269, label, children }: { width?: number; label: string; children: ReactNode }) {
  return (
    <Specimen label={label} className="shrink-0">
      <div className="@container/panel flex flex-col bg-sidebar py-2" style={{ width }}>
        {children}
      </div>
    </Specimen>
  );
}

function Chats() {
  return (
    <div className="flex flex-wrap gap-5">
      {[200, 209, 229, 259, 269].map((width) => (
        <Panel key={width} width={width} label={`${width} wide`}>
          <ChatRows label="Chats" chats={EVERY_LINE} selectedId={EVERY_LINE[5]!.id} />
        </Panel>
      ))}
    </div>
  );
}

function MoreChats() {
  const [sample, waiting] = [EVERY_LINE[11]!, EVERY_LINE[12]!];
  const nothing = () => undefined;
  return (
    <div className="flex flex-wrap gap-5">
      <Panel width={479} label="479 wide">
        <ChatRows label="Chats" chats={EVERY_LINE.slice(0, 13)} />
      </Panel>
      <Panel label="In Chats: what someone else wrote last">
        <ChatRows label="Chats" chats={WITH_PEOPLE} people />
        <PanelHeading as="h4" className="mx-2">
          Drawn by hand
        </PanelHeading>
        <ul className="px-2">
          <ChatRow chat={sample} time="9:02 AM" unread onOpen={nothing} onAction={nothing} />
          <ChatRow chat={waiting} time="Dec 12" unread pinned line={{ text: "Something new, pinned, and too long" }} onOpen={nothing} onAction={nothing} />
          <ChatRow chat={sample} time="9:02 AM" line={{}} onOpen={nothing} onAction={nothing} />
        </ul>
      </Panel>
      <div className="flex flex-col gap-5">
        <Panel label="In a team folder's box">
          <div className="px-2">
            <TeamRowsBox team={TEAMS[3]}>
              <ChatRows boxed label="Chats of Development" chats={EVERY_LINE.slice(1, 4)} selectedId={EVERY_LINE[2]!.id} />
            </TeamRowsBox>
          </div>
        </Panel>
        <Panel label="Loading, failed, none">
          <PanelHeading className="mx-2" action={<SeeAllChats />}>
            Chats
          </PanelHeading>
          <PanelLoading rows={2} tall />
          <PanelError what="your chats" onRetry={nothing} />
          <PanelNote>No chats yet. Ask an agent something to start one.</PanelNote>
        </Panel>
      </div>
    </div>
  );
}

function Filters() {
  const filter = useTeamFilter({ words: ["private"] });
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set(["marketing"]));
  const counts: Record<string, number> = { sales: 1, success: 2, dev: 3, marketing: 12 };
  return (
    <div className="flex flex-wrap gap-5">
      <Panel label="Everything, or one folder">
        <PinnedRows>
          <PinnedRow label="Everyone" icon={Clock01Icon} selected />
        </PinnedRows>
        <PanelHeading className="mx-2">Team Folders</PanelHeading>
        <TeamFolders filter={filter} all="All folders" />
      </Panel>
      <Panel label="With how many">
        <PinnedRows>
          <NewRow label="New routine" />
        </PinnedRows>
        <PanelHeading className="mx-2">Team Folders</PanelHeading>
        <TeamFolders filter={filter} count={(each) => counts[each.id]} />
      </Panel>
      <Panel label="That open too">
        <PinnedRows>
          <PinnedRow label="All designs" icon={Clock01Icon} selected={filter.chosen === null} trailing={18} />
        </PinnedRows>
        <PanelHeading className="mx-2">Team Folders</PanelHeading>
        <TeamFolders
          filter={filter}
          count={(each) => counts[each.id]}
          open={open}
          onToggle={(id, value) => setOpen(new Set(value ? [...open, id] : [...open].filter((each) => each !== id)))}
          rows={(each) =>
            counts[each.id] ? (
              <>
                <TeamBoxRow label="Holiday sale" icon={<ColorIcon name="designs" />} onClick={() => undefined} />
                <TeamBoxRow label="A poster with a name that is much too long" icon={<ColorIcon name="designs" />} onClick={() => undefined} selected />
              </>
            ) : (
              <PanelNote boxed>Nothing yet</PanelNote>
            )
          }
        />
      </Panel>
      <Panel label="With their tools">
        <PanelHeading className="mx-2">Team Folders</PanelHeading>
        <TeamFolders filter={filter} logos={(each) => (each.id === "dev" ? <ColorIcon name="repo" /> : null)} />
        <PanelHeading className="mx-2">Private</PanelHeading>
        <PinnedRows>
          <PanelRow label="A row without a box" icon={<FolderIcon />} />
        </PinnedRows>
      </Panel>
      <Panel label="While they load">
        <PanelHeading className="mx-2">Team Folders</PanelHeading>
        <div className="px-2">
          <TeamBoxesLoading />
        </div>
      </Panel>
      <Panel width={199} label="199 wide">
        <TeamFolders filter={filter} all="All folders" count={(each) => counts[each.id]} />
      </Panel>
    </div>
  );
}

const LOOKS: { name: string; team: IconTeam }[] = [
  ...["home", "chart", "support", "code", "megaphone", "data", "design", "money", "legal", "briefcase"].map((icon) => ({ name: icon, team: { icon, color: "indigo" as const } })),
  ...(["indigo", "violet", "magenta", "red", "orange", "saffron"] as const).map((color) => ({ name: color, team: { icon: "people", color } })),
  ...["blue", "teal", "green", "gray"].map((color) => ({ name: `a picked ${color} icon`, team: { icon: null, customIcon: `icon:of-star:${color}`, color: "indigo" as const } })),
];

function Boxes() {
  return (
    <div className="flex flex-wrap gap-5">
      {LOOKS.map(({ name, team: look }) => (
        <Panel key={name} width={230} label={name}>
          <div role="tree" aria-label={name} className="px-2">
            <TeamRowsBox team={look}>
              <TreeRow depth={0} expanded strong icon={<TeamFolderSquare team={look} />}>
                Team folder
              </TreeRow>
              <TreeRow depth={1} icon={<FileIcon name="roadmap.md" />} trailing={<span className="text-xs text-muted-foreground">8/14</span>}>
                roadmap.md
              </TreeRow>
              <TreeRow depth={1} icon={<FileIcon name="budget.xlsx" />} className="bg-(--row-hover)" trailing={<span className="text-xs text-muted-foreground">Hover</span>}>
                budget.xlsx
              </TreeRow>
              <TreeRow depth={1} selected icon={<FileIcon name="photo.png" />} trailing={<span className="text-xs text-muted-foreground">Selected</span>}>
                photo.png
              </TreeRow>
              {name === "home" ? (
                <>
                  <TreeRow depth={1} icon={<FileIcon name="notes.md" />}>Everything the board asked last month.md</TreeRow>
                  <TreeRow depth={1} icon={<FileIcon name="budget.xlsx" />}>תקציב שנתי של כל המחלקות לשנה הבאה.xlsx</TreeRow>
                </>
              ) : null}
            </TeamRowsBox>
          </div>
        </Panel>
      ))}
    </div>
  );
}

export function SidePanelGallery() {
  return (
    <QueryClientProvider client={client}>
      <ActiveWorkspaceContext value={ACTIVE}>
        <WorkspaceRuntimeProvider workspaceId={WORKSPACE_ID}>
          <main className="flex min-h-svh flex-col gap-10 bg-background px-8 py-8">
            <h1 className="text-lg font-semibold">Side panel</h1>
            <BoardPair stacked id="chats" number="1" title="What a chat says, and what goes when it gets narrow" board={Chats} />
            <BoardPair stacked id="more-chats" number="2" title="Wide, with other people, in a box, and while there is nothing to show" board={MoreChats} />
            <BoardPair stacked id="filters" number="3" title="Team folders as a filter" board={Filters} />
            <BoardPair stacked id="boxes" number="4" title="Every folder's color" board={Boxes} />
          </main>
        </WorkspaceRuntimeProvider>
      </ActiveWorkspaceContext>
    </QueryClientProvider>
  );
}
