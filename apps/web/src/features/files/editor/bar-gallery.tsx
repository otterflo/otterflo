import { useRef, useState, type ReactNode } from "react";
import { Add01Icon, FitToScreenIcon, KeyboardIcon, Redo02Icon, Undo02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import type { TreeNode } from "@/lib/tree/tree-state";
import { PERSON_COLORS } from "@/lib/live/colors";
import { FavoriteStar } from "@/features/side-panel/favorite-star";
import { FaceStack } from "@/features/live/faces";
import { ProjectIcon } from "@/features/tasks/work-icons";
import { OpenInDesignButton } from "@/features/design/open-in-design-button";
import { HomeGalleryProviders } from "../home/dev-gallery";
import { NodeIcon } from "../node-icon";
import { AskAboutFileButton } from "./ask-about-file";
import { BreadcrumbView, FileBarControls, SaveStatus } from "./file-bar";
import { FileMenu, FileMenuView, fileMenuGroups, type FileMenuEntry } from "./file-menu";
import { DocKeysCard } from "./markdown-body";
import type { BodyMode } from "./file-body";
import { ViewSwitch, viewSwitchSpec, type ViewKind } from "./view-switch";

/*
 * Development only (`/dev/file-bar`, router.tsx's devRoutes): the bar above every open file (First
 * Light, "File header (unified)") for each kind side by side, light and dark, then beside a chat
 * (600 wide: the middle folders fold, then the name truncates, Saved is a check, Open in Design an
 * arrow), and the ··· open. The bar's own pieces on made-up files; no backend.
 */

const at = "2026-12-13T09:00:00Z";
const by = { userId: "u-alex", name: "Alex Morgan", agent: null, runId: null };
const folder = (id: string, name: string, parentId: string | null, rootId: string): TreeNode => ({ id, parentId, rootId, kind: "folder", name, path: "", updatedAt: at, updatedBy: by });
const file = (id: string, name: string, parentId: string, rootId: string, mediaType: string | null = null): TreeNode => ({
  id,
  parentId,
  rootId,
  kind: "file",
  name,
  path: "",
  mediaType,
  version: 3,
  updatedAt: at,
  updatedBy: by,
});

const FERNWAY: Pick<Team, "color" | "icon"> = { color: "orange", icon: "megaphone" };
const COPPERVALE: Pick<Team, "color" | "icon"> = { color: "magenta", icon: "people" };
const fernway = folder("r-fern", "Fernway", null, "r-fern");
const projects = folder("f-projects", "Projects", "r-fern", "r-fern");
const spring = folder("f-spring", "Spring launch", "f-projects", "r-fern");
const brand = folder("f-brand", "brand", "r-fern", "r-fern");
const coppervale = folder("r-copper", "Coppervale", null, "r-copper");
const copperProjects = folder("c-projects", "Projects", "r-copper", "r-copper");
const onboarding = folder("c-onboarding", "Onboarding guide", "c-projects", "r-copper");
const tasks = folder("c-tasks", "Tasks", "c-onboarding", "r-copper");

const SPRING_TRAIL = [fernway, projects, spring];
const PROJECT_FOLDERS = new Set([spring.id, onboarding.id]);
const SAM = { kind: "person" as const, key: "sam", name: "Sam Taylor", color: PERSON_COLORS[1].hex };
const DANA = { kind: "person" as const, key: "dana", name: "Dana Brooks", color: PERSON_COLORS[2].hex };

interface Sample {
  label: string;
  node: TreeNode;
  trail: TreeNode[];
  team: Pick<Team, "color" | "icon">;
  role: Parameters<typeof NodeIcon>[0]["role"];
  view: ViewKind | null;
  /** The view it shows: a code file in Edit says Saved. */
  mode?: BodyMode;
  presence?: boolean;
  saved?: boolean;
  action?: boolean;
  extra?: FileMenuEntry[][];
}

const noop = () => {};
const DESIGN_ITEMS: FileMenuEntry[] = [
  { id: "undo", label: "Undo", icon: Undo02Icon, shortcut: "mod+z", onSelect: noop },
  { id: "redo", label: "Redo", icon: Redo02Icon, shortcut: "shift+mod+z", onSelect: noop },
  { id: "new-artboard", label: "New artboard", icon: Add01Icon, onSelect: noop },
  { id: "zoom-fit", label: "Zoom to fit", icon: FitToScreenIcon, shortcut: "shift+1", onSelect: noop },
];

const TASK_NAME = "COPV-18 Write the “Switching from spreadsheets” section of the onboarding guide";
const SAMPLES: Sample[] = [
  { label: "Page", node: file("n-plan", "Launch plan.md", spring.id, "r-fern", "text/markdown"), trail: SPRING_TRAIL, team: FERNWAY, role: "page", view: "page", presence: true, saved: true },
  { label: "Design", node: folder("n-pricing", "Pricing toggle bug", spring.id, "r-fern"), trail: SPRING_TRAIL, team: FERNWAY, role: "design", view: "design", saved: true, action: true, extra: [DESIGN_ITEMS] },
  { label: "Task", node: file("n-task", `${TASK_NAME}.md`, tasks.id, "r-copper", "text/markdown"), trail: [coppervale, copperProjects, onboarding, tasks], team: COPPERVALE, role: "task", view: "task", saved: true },
  { label: "Sheet", node: file("n-sheet", "social-videos.csv", spring.id, "r-fern", "text/csv"), trail: SPRING_TRAIL, team: FERNWAY, role: "file", view: "sheet", saved: true },
  { label: "Code · view", node: file("n-json", "tokens.json", brand.id, "r-fern", "application/json"), trail: [fernway, brand], team: FERNWAY, role: "file", view: "text" },
  { label: "Code · edit", node: file("n-json-edit", "tokens.json", brand.id, "r-fern", "application/json"), trail: [fernway, brand], team: FERNWAY, role: "file", view: "text", mode: "source", saved: true },
  { label: "Image", node: file("n-image", "hero.png", brand.id, "r-fern", "image/png"), trail: [fernway, brand], team: FERNWAY, role: "file", view: null },
];

function Bar({ sample }: { sample: Sample }) {
  const [mode, setMode] = useState<BodyMode>(sample.mode ?? "rich");
  // A page's Doc keys, in its ··· (as the editor panel adds them), open under the ··· button.
  const more = useRef<HTMLButtonElement>(null);
  const [keys, setKeys] = useState(false);
  const extra = sample.view === "page" ? [[{ id: "doc-keys", label: "Doc keys", icon: KeyboardIcon, onSelect: () => setKeys(true) }]] : sample.extra;
  const name = sample.role === "task" ? TASK_NAME : sample.node.name;
  return (
    <BreadcrumbView
      chain={sample.trail}
      team={sample.team}
      name={name}
      // A project's folder shows the project's mark, as the editor's breadcrumb does.
      folderIcon={(each) => (PROJECT_FOLDERS.has(each.id) ? <ProjectIcon size="xs" /> : null)}
      fileIcon={<NodeIcon name={sample.node.name} mediaType={sample.node.mediaType} role={sample.role} status={sample.role === "task" ? "in_progress" : null} strokeWidth={1.75} className="size-3.5 shrink-0" />}
      afterName={<FavoriteStar node={sample.node} className="-ml-0.5" />}
      className="rounded-[10px] border border-border bg-background pr-2 pl-3.5"
      trailing={
        <FileBarControls
          presence={sample.presence ? <FaceStack subjects={[SAM, DANA]} /> : null}
          saved={sample.saved && (sample.view !== "text" || mode === "source") ? <SaveStatus status="saved" /> : null}
          viewSwitch={sample.view ? <ViewSwitch spec={viewSwitchSpec(sample.view, sample.node.name.endsWith(".tsv") ? "tsv" : "csv")} value={mode} onChange={setMode} bindShortcut={false} /> : null}
          action={sample.action ? <OpenInDesignButton onClick={noop} /> : null}
          ask={<AskAboutFileButton node={sample.node} />}
          more={
            <>
              <FileMenu node={sample.node} extra={extra} triggerRef={more} />
              <DocKeysCard open={keys} onOpenChange={setKeys} anchor={more} />
            </>
          }
        />
      }
    />
  );
}

function Rows({ samples, width }: { samples: Sample[]; width?: number }) {
  return (
    <div className="flex flex-col gap-4">
      {samples.map((sample) => (
        <div key={sample.label} className="flex items-center gap-4">
          <span className="w-24 shrink-0 text-xs text-muted-foreground">{sample.label}</span>
          <div className="min-w-0 flex-1" style={width ? { maxWidth: width } : undefined}>
            <Bar sample={sample} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Board({ theme, color, children, title, note }: { theme: "light" | "dark"; color?: string | null; title: string; note: string; children: ReactNode }) {
  return (
    <section data-theme={color ?? undefined} className={cn(theme, "flex flex-col gap-6 bg-background p-10 text-foreground")}>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{note}</p>
      </div>
      {children}
    </section>
  );
}

const byLabel = (label: string) => SAMPLES.find((sample) => sample.label === label)!;
const COMMON = fileMenuGroups({ write: true, file: true, move: true }, { "change-icon": noop, "copy-link": noop, download: noop, history: noop, rename: noop, move: noop, delete: noop });

/** `?theme=light` or `dark` for one side; `?color=kelp` (any color theme) for its colors; `?menu` for the ··· open alone (an open menu covers what is under it). */
export function FileBarGallery() {
  const params = new URLSearchParams(globalThis.location?.search);
  const theme = params.get("theme");
  const color = params.get("color");
  const themes: ("light" | "dark")[] = theme === "light" || theme === "dark" ? [theme] : ["dark", "light"];
  return (
    <HomeGalleryProviders>
      <div className="min-h-svh bg-background">
        {params.has("menu") ? null : themes.map((each) => (
          <div key={each} data-shot={`file-bar-${each}`}>
            <Board theme={each} color={color} title="File header" note="Same slots, same order, every kind of file. Only the view names and the one action change.">
              <Rows samples={SAMPLES} />
            </Board>
            <Board theme={each} color={color} title="Beside a chat" note="Middle folders fold first, then the name truncates. Saved becomes a check, Open in Design an arrow.">
              <Rows samples={[byLabel("Task"), byLabel("Design"), byLabel("Page"), byLabel("Code · edit")]} width={600} />
            </Board>
          </div>
        ))}
        {params.has("menu") ? (
          <div data-shot="file-bar-menu" className={themes[0]}>
            <Board theme={themes[0]!} title="··· on every file" note="Change icon moves here. The same items for every kind; a design's own come first.">
              <div className="flex h-[480px] items-start pl-28">
                <FileMenuView groups={[DESIGN_ITEMS, ...COMMON]} defaultOpen />
              </div>
            </Board>
          </div>
        ) : null}
      </div>
    </HomeGalleryProviders>
  );
}
