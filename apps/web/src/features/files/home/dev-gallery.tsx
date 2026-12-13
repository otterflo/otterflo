import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import type { Team } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import { emptyTree, loadTree, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { WorkspaceRuntimeProvider } from "@/shell/runtime/workspace-runtime";
import { BoardPair, Specimen, ThemePanel, type GalleryTheme } from "@/routes/dev/gallery-kit";
import type { FilesHome, HomeChange, HomeComment, HomeRun, HomeSuggestion } from "./api";
import type { HomeWho } from "./group";
import { FilesHomeView, type FilesHomeViewProps } from "./home-page";
import { HomeTopSample, TeamspacePluginsSample } from "@/features/home/dev-samples";

/*
 * Development only (`/dev/files-home`, registered only in dev builds): Files Home (W139) with
 * made-up files, changes, runs and comments, light and dark: loaded (with each preview and each
 * kind of row), People and Agents, nothing new, loading, a failed read, a new workspace, and a
 * narrow Home at three widths, for how a row's chips cut and fold. For review and screenshots; the
 * screen itself reads the API and the storage service.
 */

const NOW = new Date(2026, 11, 6, 15, 0);
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const JORDAN = { userId: "u-jordan", name: "Jordan Carter" };
const DANA = { userId: "u-dana", name: "Dana Brooks" };
const CASEY = { userId: "u-casey", name: "Casey Foster" };
const CLAUDE = { id: "claude-code", name: "Claude Code" };
const OTTERFLO = { id: "otterflo", name: "Otterflo" };
const CODEX = { id: "codex", name: "Codex" };

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: ALEX.userId, name: ALEX.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-gallery" },
  workspace: { id: "ws-gallery", name: "Acme", slug: "acme", role: "member" },
};

const team = (id: string, name: string, color: Team["color"], icon: string, isGeneral = false): Team => ({ id: `t-${id}`, name, key: name.slice(0, 3).toUpperCase(), color, icon, rootId: id, isGeneral, memberCount: 4, isMember: true });
const TEAMS = [team("r-general", "General", "saffron", "home", true), team("r-fern", "Fernway", "orange", "megaphone"), team("r-hearth", "Hearth & Co.", "magenta", "design"), team("r-studio", "Studio", "violet", "people")];
const BY_ROOT: ReadonlyMap<string, Team> = new Map(TEAMS.map((each) => [each.rootId, each]));

const by = (person: { userId: string; name: string }, agent: { id: string; name: string } | null = null, runId: string | null = null) => ({ ...person, agent, runId });
function folder(id: string, parentId: string | null, name: string, rootId: string): TreeNode {
  return { id, parentId, rootId, kind: "folder", name, path: "", updatedAt: ago(9000), updatedBy: by(ALEX) };
}
function file(id: string, parentId: string, name: string, rootId: string, mediaType: string, updated: { minutes: number; who: ReturnType<typeof by> }): TreeNode {
  return { id, parentId, rootId, kind: "file", name, path: "", version: 4, size: 2_000, mediaType, updatedAt: ago(updated.minutes), updatedBy: updated.who };
}

const NODES: TreeNode[] = [
  ...TEAMS.map((each) => folder(each.rootId, null, each.name, each.rootId)),
  folder("f-spring", "r-fern", "Spring launch", "r-fern"),
  file("n-brief", "f-spring", "Spring launch brief.md", "r-fern", "text/markdown", { minutes: 20, who: by(JORDAN, CLAUDE, "run-jordan") }),
  file("n-press", "f-spring", "press-kit.md", "r-fern", "text/markdown", { minutes: 20, who: by(JORDAN, CLAUDE, "run-jordan") }),
  file("n-email", "f-spring", "launch-email.md", "r-fern", "text/markdown", { minutes: 12, who: by(ALEX, CLAUDE, "run-alex") }),
  file("n-partners", "f-spring", "partners.csv", "r-fern", "text/csv", { minutes: 12, who: by(ALEX, CLAUDE, "run-alex") }),
  file("n-signups", "r-fern", "signups.csv", "r-fern", "text/csv", { minutes: 200, who: by(SAM) }),
  folder("f-holiday", "r-hearth", "Holiday drop", "r-hearth"),
  folder("d-hero", "f-holiday", "Holiday drop hero", "r-hearth"),
  file("n-manifest", "d-hero", "design.json", "r-hearth", "application/json", { minutes: 600, who: by(DANA) }),
  folder("d-boards", "d-hero", "artboards", "r-hearth"),
  file("n-board", "d-boards", "hero-desktop.html", "r-hearth", "text/html", { minutes: 600, who: by(DANA) }),
  ...Array.from({ length: 6 }, (_, index) => file(`n-photo-${index}`, "f-holiday", `drop-${index + 1}.png`, "r-hearth", "image/png", { minutes: 240, who: by(SAM) })),
  folder("f-site", "r-general", "Website refresh", "r-general"),
  file("n-pricing", "f-site", "pricing-page.pdf", "r-general", "application/pdf", { minutes: 300, who: by(CASEY) }),
  file("n-hero-copy", "f-site", "hero-copy.md", "r-general", "text/markdown", { minutes: 1, who: by(CASEY, OTTERFLO, "run-casey") }),
  folder("f-brand", "r-studio", "Brand", "r-studio"),
  file("n-voice", "f-brand", "brand-voice.md", "r-studio", "text/markdown", { minutes: 180, who: by(DANA, CODEX, "run-dana") }),
];
const TREE: TreeState = loadTree(emptyTree, { full: true, cursor: "90", removed: [], nodes: NODES });
const NEW_WORKSPACE: TreeState = loadTree(emptyTree, { full: true, cursor: "2", removed: [], nodes: TEAMS.map((each) => folder(each.rootId, null, each.name, each.rootId)) });

let seq = 200;
function change(nodeId: string, minutes: number, who: ReturnType<typeof by>, kind: HomeChange["kind"] = "update"): HomeChange {
  const node = NODES.find((each) => each.id === nodeId)!;
  seq -= 1;
  return {
    seq,
    nodeId,
    rootId: node.rootId,
    fromRootId: null,
    parentId: node.parentId,
    kind,
    nodeKind: node.kind,
    name: node.name,
    path: "",
    version: 4,
    size: 2_000,
    mediaType: node.mediaType ?? null,
    by: { ...who, device: null },
    at: ago(minutes),
  };
}

const run = (id: string, state: HomeRun["state"], agent: { id: string; name: string }, person: { userId: string; name: string }): HomeRun => ({ id, status: state === "working" ? "running" : "finished", state, agent, person, chatId: null, taskId: null, finishedAt: state === "working" ? null : ago(10) });
const comment: HomeComment = {
  id: "c-1",
  threadId: "c-1",
  nodeId: "n-pricing",
  rootId: "r-general",
  name: "pricing-page.pdf",
  path: "/General/Website refresh/pricing-page.pdf",
  nodeKind: "file",
  mediaType: "application/pdf",
  body: "Can we drop the third tier?",
  author: CASEY,
  agent: null,
  at: ago(300),
};
const suggestion = (nodeId: string, reason: HomeSuggestion["reason"], minutes: number, who: HomeSuggestion["by"]): HomeSuggestion => {
  const node = NODES.find((each) => each.id === nodeId)!;
  return { nodeId, rootId: node.rootId, name: node.name, path: "", nodeKind: node.kind, mediaType: node.mediaType ?? null, version: 4, reason, at: ago(minutes), by: who, runId: null };
};

const HOME: FilesHome = {
  since: new Date(2026, 11, 5, 18, 40).toISOString(),
  suggestions: [
    suggestion("n-email", "agent_changed", 12, { ...ALEX, agent: CLAUDE }),
    suggestion("n-brief", "edited", 24 * 60, null),
    suggestion("n-signups", "commented", 90, SAM),
    suggestion("n-board", "shared", 600, DANA),
    suggestion("n-pricing", "commented", 300, CASEY),
  ],
  changes: [
    change("n-hero-copy", 1, by(CASEY, OTTERFLO, "run-casey")),
    change("n-email", 12, by(ALEX, CLAUDE, "run-alex")),
    change("n-partners", 13, by(ALEX, CLAUDE, "run-alex")),
    change("n-brief", 20, by(JORDAN, CLAUDE, "run-jordan")),
    change("n-press", 21, by(JORDAN, CLAUDE, "run-jordan")),
    change("n-brief", 60, by(JORDAN)),
    change("n-voice", 180, by(DANA, CODEX, "run-dana")),
    ...Array.from({ length: 6 }, (_, index) => change(`n-photo-${index}`, 240, by(SAM), "create")),
  ],
  runs: [run("run-casey", "working", OTTERFLO, CASEY), run("run-alex", "open", CLAUDE, ALEX), run("run-jordan", "open", CLAUDE, JORDAN), run("run-dana", "kept", CODEX, DANA)],
  comments: [comment],
  more: false,
};

/** File contents for the previews, as the storage service would send them. */
const CONTENT: Record<string, { text: string; mediaType: string }> = {
  "n-brief": { mediaType: "text/markdown", text: "# Spring launch brief\nLaunch day: Fri, Dec 25\n\n## Goals\n- Grow signups by 20%\n- Two partner posts a week\n\n## Timeline\n1. Teasers from Dec 14\n2. Press kit to partners Dec 18\n\n## FAQ\nWho is it for? Studios of 5 to 50." },
  "n-email": { mediaType: "text/markdown", text: "# Launch email\nSubject: Spring is here\n\nHi there,\nOur spring collection lands Friday.\n\n## Highlights\n- New colors\n- Free shipping all week" },
  "n-signups": { mediaType: "text/csv", text: "Week,Signups,Source\nNov 2,412,Ads\nNov 9,655,Ads\nNov 16,1204,Partners\nNov 23,1986,Partners\nNov 30,2410,Email\nDec 7,—,\n" },
  "n-manifest": { mediaType: "application/json", text: '{"format":1,"order":["k3f9x2ab"],"files":{"k3f9x2ab":"hero-desktop.html"}}' },
  "n-board": {
    mediaType: "text/html",
    text:
      '<div data-artboard data-oid="k3f9x2ab" data-name="Hero · Desktop" style="width: 1440px; height: 900px; background: #FFF3EA; display: flex; flex-direction: column; gap: 48px; padding: 96px;">' +
      '<p data-oid="a1b2c3" data-name="Brand" style="font-size: 40px; font-weight: 700; color: #7B2D57;">Hearth &amp; Co.</p>' +
      '<h1 data-oid="d4e5f6" data-name="Headline" style="font-size: 120px; font-weight: 700; line-height: 1.05; color: #0E0F12;">The holiday drop</h1>' +
      '<p data-oid="g7h8i9" data-name="Body" style="font-size: 40px; color: #44454B;">Six gifts, made by hand, ready on the 1st.</p>' +
      '<div data-oid="j1k2l3" data-name="Button" style="width: 360px; height: 96px; border-radius: 48px; background: #C2410C;"></div></div>',
  },
};

/** A drawn picture for the image cards: shapes, not a photo. */
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><defs><linearGradient id="g" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#4A12E0"/><stop offset="1" stop-color="#FF7A30"/></linearGradient></defs><rect width="640" height="400" fill="url(#g)"/><circle cx="470" cy="150" r="70" fill="#FFF3EA" opacity="0.85"/><path d="M0 330 L180 210 L320 300 L460 230 L640 330 L640 400 L0 400Z" fill="#0E0F12" opacity="0.35"/></svg>`;

const STORAGE = {
  getText: async (nodeId: string) => {
    const content = CONTENT[nodeId];
    if (!content) throw new Error("No such file");
    return { text: content.text, mediaType: content.mediaType, version: 4, contentHash: null };
  },
  getContent: async (nodeId: string) => {
    const content = CONTENT[nodeId];
    const blob = content ? new Blob([content.text], { type: content.mediaType }) : new Blob([PICTURE], { type: "image/svg+xml" });
    return { blob, mediaType: blob.type, version: 4, contentHash: null };
  },
} as unknown as StorageClient;

/** One Home with the gallery's fixtures (also the shell gallery's Home, routes/dev/shell-gallery.tsx). */
export function Board({
  home = HOME,
  state = TREE,
  loading = false,
  error = false,
  who = "everyone",
  width,
  top = false,
  height = 860,
}: {
  home?: FilesHome | null;
  state?: TreeState;
  loading?: boolean;
  error?: boolean;
  who?: HomeWho;
  /** A fixed width, for a narrow Home; else the board's. */
  width?: number;
  /** Home's top half (the ask box, Waiting on you, Your teamspaces). */
  top?: boolean;
  height?: number | string;
}) {
  const [current, setWho] = useState<HomeWho>(who);
  const props: FilesHomeViewProps = {
    top: top ? <HomeTopSample /> : undefined,
    workspaceName: "Acme",
    me: ALEX.userId,
    state,
    storage: STORAGE,
    workspaceId: "ws-gallery",
    byRoot: BY_ROOT,
    home,
    loading,
    error,
    onRetry: () => undefined,
    now: NOW,
    who: current,
    onWho: setWho,
    onSeen: () => undefined,
    onOpen: () => undefined,
    onReview: () => undefined,
  };
  return (
    <div className="flex shrink-0 overflow-hidden rounded-lg border border-border" style={{ width, height }}>
      <FilesHomeView {...props} />
    </div>
  );
}

/** Home narrower than the boards above, at widths that hold still on any screen: chips whole, cut widest first, folded into "+N" after one, then gone (./chips.ts). */
const NARROW = [800, 700, 620];

function NarrowPanel({ theme }: { theme: GalleryTheme }) {
  return (
    <ThemePanel theme={theme}>
      <div className="flex flex-wrap items-start gap-6">
        {NARROW.map((width) => (
          <Specimen key={width} label={`${width}px wide`}>
            <Board width={width} height={700} />
          </Specimen>
        ))}
      </div>
    </ThemePanel>
  );
}

const Loaded = () => <Board />;
const WithTop = () => <Board top height={1900} />;
const WithTopSolo = () => <Board top height="calc(100vh - 60px)" />;
const People = () => <Board who="people" />;
const Agents = () => <Board who="agents" />;
const NothingNew = () => <Board home={{ ...HOME, changes: [], runs: [], comments: [] }} />;
const Loading = () => <Board loading home={null} />;
const Failed = () => <Board error home={null} />;
const NewWorkspace = () => <Board home={{ since: null, suggestions: [], changes: [], runs: [], comments: [], more: false }} state={NEW_WORKSPACE} />;

/** The workspace, queries and runtime the boards need, with nothing behind them. */
export function HomeGalleryProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } }));
  return (
    <QueryClientProvider client={queryClient}>
      <ActiveWorkspaceContext value={ACTIVE}>
        <WorkspaceRuntimeProvider workspaceId="ws-gallery">{children}</WorkspaceRuntimeProvider>
      </ActiveWorkspaceContext>
    </QueryClientProvider>
  );
}

export function FilesHomeGallery() {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } }));
  return (
    <QueryClientProvider client={queryClient}>
      <ActiveWorkspaceContext value={ACTIVE}>
        <WorkspaceRuntimeProvider workspaceId="ws-gallery">
          <div className="min-h-svh bg-muted/40 px-8 py-8">
            <div className="mx-auto flex max-w-[2400px] flex-col gap-10">
              <h1 className="text-lg font-semibold">Files Home: every state</h1>
              {/* Home as the window shows it: 320 for the activity bar and side panel, 60 for the title and status bars. */}
              <div data-shot="home-solo" className="-mx-8 flex w-screen bg-background light">
                <div aria-hidden className="w-[320px] shrink-0 border-r border-border bg-sidebar" />
                <div className="min-w-0 flex-1">
                  <WithTopSolo />
                </div>
              </div>
              <div data-shot="home">
                <BoardPair id="home" number="00" title="Home: the ask box, Waiting on you, Your Team Folders" board={WithTop} />
              </div>
              <div data-shot="teamspace-plugins">
                <BoardPair id="teamspace-plugins" number="00b" title="A team folder's plugins" board={TeamspacePluginsSample} />
              </div>
              <div data-shot="loaded">
                <BoardPair id="loaded" number="01" title="Jump back in and Since you were here" board={Loaded} />
              </div>
              <div data-shot="people">
                <BoardPair id="people" number="02" title="People only" board={People} />
              </div>
              <div data-shot="agents">
                <BoardPair id="agents" number="03" title="Agents only" board={Agents} />
              </div>
              <div data-shot="nothing-new">
                <BoardPair id="nothing-new" number="04" title="Nothing new since the last visit" board={NothingNew} />
              </div>
              <div data-shot="loading">
                <BoardPair id="loading" number="05" title="Loading" board={Loading} />
              </div>
              <div data-shot="failed">
                <BoardPair id="failed" number="06" title="The changes couldn't load" board={Failed} />
              </div>
              <div data-shot="new">
                <BoardPair id="new" number="07" title="A new workspace" board={NewWorkspace} />
              </div>
              <section id="narrow" data-shot="narrow" className="flex scroll-mt-16 flex-col gap-3">
                <h2 className="flex items-baseline gap-2 px-1 text-md font-semibold tracking-[-0.01em]">
                  <span className="text-xs font-normal text-muted-foreground">08</span>A narrow Home: chips cut, fold into +N after one, or go
                </h2>
                <NarrowPanel theme="light" />
                <NarrowPanel theme="dark" />
              </section>
            </div>
          </div>
        </WorkspaceRuntimeProvider>
      </ActiveWorkspaceContext>
    </QueryClientProvider>
  );
}
