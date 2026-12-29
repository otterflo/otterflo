import { useRef, useState, type ReactNode } from "react";
import { HeaderTime } from "@otterflo/ui/components/page-header";
import { KeyboardIcon, SourceCodeIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import type { TreeNode } from "@/lib/tree/tree-state";
import { PERSON_COLORS } from "@/lib/live/colors";
import { FaceStack } from "@/features/live/faces";
import { ProjectIcon } from "@/features/tasks/work-icons";
import { TeamFolderSquare } from "../file-icon";
import { HomeGalleryProviders } from "../home/dev-gallery";
import { NodeIcon } from "../node-icon";
import { FileBarControls, FileTop, SaveStatus, type Places } from "./file-bar";
import { FileMenu, FileMenuView, fileMenuGroups } from "./file-menu";
import { DocKeysCard } from "./markdown-body";
import type { BodyMode } from "./file-body";
import { EditButton, otherViewLabel, viewSwitchSpec, type ViewKind } from "./view-switch";

/*
 * Development only (`/dev/file-bar`, router.tsx's devRoutes): the row on top of every open file for each
 * kind side by side, light and dark, then beside a chat (600 wide: the outer places fold, then the
 * name is cut), and the ··· open. The row's own pieces on made-up files; no backend.
 */

const at = "2026-12-13T09:00:00Z";
const by = { userId: "u-alex", name: "Alex Morgan", agent: null, runId: null };
const thing = (kind: "file" | "folder", id: string, name: string, mediaType: string | null = null): TreeNode => ({
  id,
  parentId: "f-in",
  rootId: "r-in",
  kind,
  name,
  path: "",
  mediaType,
  version: 3,
  updatedAt: at,
  updatedBy: by,
});

const FERNWAY: Pick<Team, "color" | "icon"> = { color: "orange", icon: "megaphone" };
const COPPERVALE: Pick<Team, "color" | "icon"> = { color: "magenta", icon: "people" };
const team = (label: string, of: Pick<Team, "color" | "icon">) => ({ icon: <TeamFolderSquare team={of} />, label, onClick: () => {} });
const folder = (label: string) => ({ label, onClick: () => {} });
const project = (label: string) => ({ icon: <ProjectIcon />, label, onClick: () => {} });
const SPRING: Places = [team("Fernway", FERNWAY), folder("Projects"), project("Spring launch")];
const BRAND: Places = [team("Fernway", FERNWAY), folder("brand")];

const SAM = { kind: "person" as const, key: "sam", name: "Sam Taylor", color: PERSON_COLORS[1].hex };
const DANA = { kind: "person" as const, key: "dana", name: "Dana Brooks", color: PERSON_COLORS[2].hex };

interface Sample {
  label: string;
  node: TreeNode;
  where: Places;
  role: Parameters<typeof NodeIcon>[0]["role"];
  view: ViewKind | null;
  /** The view it shows: a code file that is being edited has Done. */
  mode?: BodyMode;
  presence?: boolean;
  unsaved?: boolean;
}

const noop = () => {};

const TASK_NAME = "COPV-18 Write the “Switching from spreadsheets” section of the onboarding guide";
const SAMPLES: Sample[] = [
  { label: "Page", node: thing("file", "n-plan", "Launch plan.md", "text/markdown"), where: SPRING, role: "page", view: "page", presence: true },
  { label: "Not saved", node: thing("file", "n-notes", "Launch notes.md", "text/markdown"), where: SPRING, role: "page", view: "page", unsaved: true },
  { label: "Design", node: thing("folder", "n-pricing", "Pricing toggle bug"), where: SPRING, role: "design", view: null },
  { label: "Task", node: thing("file", "n-task", `${TASK_NAME}.md`, "text/markdown"), where: [team("Coppervale", COPPERVALE), folder("Projects"), project("Onboarding guide"), folder("Tasks")], role: "task", view: "task" },
  { label: "Sheet", node: thing("file", "n-sheet", "social-videos.csv", "text/csv"), where: SPRING, role: "file", view: "sheet" },
  { label: "Code", node: thing("file", "n-json", "tokens.json", "application/json"), where: BRAND, role: "file", view: "text" },
  { label: "Code, edited", node: thing("file", "n-json-edit", "tokens.json", "application/json"), where: BRAND, role: "file", view: "text", mode: "source" },
  { label: "Image", node: thing("file", "n-image", "hero.png", "image/png"), where: BRAND, role: "file", view: null },
];

function Row({ sample }: { sample: Sample }) {
  const [mode, setMode] = useState<BodyMode>(sample.mode ?? "rich");
  // A page's keys, in its ··· (as the editor panel adds them), open under the ··· button.
  const more = useRef<HTMLButtonElement>(null);
  const [keys, setKeys] = useState(false);
  const spec = sample.view ? viewSwitchSpec(sample.view, "csv") : null;
  const other = spec && sample.view !== "text" ? { id: "view", label: otherViewLabel(spec, mode), icon: SourceCodeIcon, shortcut: spec.shortcut, onSelect: () => setMode(mode === "rich" ? "source" : "rich") } : null;
  const own = [...(other ? [other] : []), ...(sample.view === "page" ? [{ id: "doc-keys", label: "Doc keys", icon: KeyboardIcon, onSelect: () => setKeys(true) }] : [])];
  return (
    <div className="rounded-[10px] border border-line-raised bg-background">
      <FileTop
        id={null}
        places={[
          ...sample.where,
          {
            icon: <NodeIcon name={sample.node.name} mediaType={sample.node.mediaType} role={sample.role} status={sample.role === "task" ? "in_progress" : null} />,
            label: sample.role === "task" ? TASK_NAME : sample.node.name,
          },
        ]}
        actions={
          <FileBarControls
            presence={sample.presence ? <FaceStack subjects={[SAM, DANA]} /> : null}
            saved={<SaveStatus status={sample.unsaved ? "unsaved" : "saved"} onRetry={noop} />}
            viewSwitch={sample.view === "text" || mode === "source" ? <EditButton editing={mode === "source"} onChange={setMode} /> : null}
            time={<HeaderTime time="8:49 AM" label="Changed by Otterflo at 8:49 AM" onClick={noop} />}
            more={
              <>
                <FileMenu node={sample.node} extra={own.length ? [own] : []} triggerRef={more} />
                <DocKeysCard open={keys} onOpenChange={setKeys} anchor={more} />
              </>
            }
          />
        }
      />
    </div>
  );
}

function Rows({ samples, width }: { samples: Sample[]; width?: number }) {
  return (
    <div className="flex flex-col gap-4">
      {samples.map((sample) => (
        <div key={sample.label} className="flex items-center gap-4">
          <span className="w-24 shrink-0 text-xs text-muted-foreground">{sample.label}</span>
          <div className="min-w-0 flex-1" style={width ? { maxWidth: width } : undefined}>
            <Row sample={sample} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Board({ theme, children, title, note }: { theme: "light" | "dark"; title: string; note: string; children: ReactNode }) {
  return (
    <section className={cn(theme, "flex flex-col gap-6 bg-background p-10 text-foreground")}>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{note}</p>
      </div>
      {children}
    </section>
  );
}

const byLabel = (label: string) => SAMPLES.find((sample) => sample.label === label)!;
const COMMON = fileMenuGroups({ write: true, file: true, move: true, starred: false }, { ask: noop, "change-icon": noop, favorite: noop, "copy-link": noop, download: noop, history: noop, rename: noop, move: noop, delete: noop });

/** `?theme=light` or `dark` for one side; `?menu` for the ··· open alone (an open menu covers what is under it). */
export function FileBarGallery() {
  const params = new URLSearchParams(globalThis.location?.search);
  const theme = params.get("theme");
  const themes: ("light" | "dark")[] = theme === "light" || theme === "dark" ? [theme] : ["dark", "light"];
  return (
    <HomeGalleryProviders>
      <div className="min-h-svh bg-background">
        {params.has("menu")
          ? null
          : themes.map((each) => (
              <div key={each} data-shot={`file-bar-${each}`}>
                <Board theme={each} title="An open file's row" note="The same slots in the same order for every kind of file.">
                  <Rows samples={SAMPLES} />
                </Board>
                <Board theme={each} title="Beside a chat" note="The outer places fold first, then the words of the time, then the name is cut.">
                  <Rows samples={[byLabel("Task"), byLabel("Design"), byLabel("Page"), byLabel("Code, edited")]} width={600} />
                </Board>
              </div>
            ))}
        {params.has("menu") ? (
          <div data-shot="file-bar-menu" className={themes[0]}>
            <Board theme={themes[0]!} title="··· on every file" note="The same items for every kind; a kind's own come first.">
              <div className="flex h-[480px] items-start pl-28">
                <FileMenuView groups={COMMON} defaultOpen />
              </div>
            </Board>
          </div>
        ) : null}
      </div>
    </HomeGalleryProviders>
  );
}
