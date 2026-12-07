import { Button } from "@otterflo/ui/components/button";
import { Tree, TreeAgentDot, TreeRow } from "@otterflo/ui/components/tree";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { DesignIcon, FileIcon, FolderIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { NodeIcon } from "@/features/files/node-icon";
import { RepoFolderIcon } from "@/features/github/github-bits";
import { cn } from "@otterflo/ui/lib/utils";
import { COLOR_THEMES, themeAttribute, type ColorTheme } from "@/lib/theme/color-theme";
import { Caption, type GalleryTheme } from "./gallery-kit";

/*
 * Development only (`/dev/themes`): each color theme (packages/ui/src/styles/themes.css) on the
 * same file tree, light and dark, with the file icons in the theme's colors.
 */

type Row = { depth: number; name: string; icon: React.ReactNode; expanded?: boolean; selected?: boolean; agent?: boolean; strong?: boolean };

const ROWS: Row[] = [
  { depth: 0, name: "Fernway", icon: <TeamFolderSquare team={{ color: "orange", icon: "megaphone" }} size={16} />, expanded: true, strong: true },
  { depth: 1, name: "brand", icon: <FolderIcon />, expanded: true },
  { depth: 2, name: "logos", icon: <FolderIcon />, expanded: false },
  { depth: 2, name: "brand.md", icon: <FileIcon name="brand.md" /> },
  { depth: 2, name: "logo.svg", icon: <FileIcon name="logo.svg" /> },
  { depth: 2, name: "tokens.json", icon: <FileIcon name="tokens.json" /> },
  { depth: 1, name: "Projects", icon: <NodeIcon name="Projects" role="projects" />, expanded: true },
  { depth: 2, name: "Spring launch", icon: <NodeIcon name="Spring launch" role="projectFolder" />, expanded: true },
  { depth: 3, name: "App screens", icon: <DesignIcon /> },
  { depth: 3, name: "tasks", icon: <NodeIcon name="tasks" role="tasks" />, expanded: true },
  { depth: 4, name: "FERN-2 Write the launch announcement", icon: <TaskStatusIcon status="in_progress" className="size-4" /> },
  { depth: 3, name: "Launch announcement.md", icon: <FileIcon name="Launch announcement.md" />, selected: true },
  { depth: 3, name: "Press kit.pdf", icon: <FileIcon name="Press kit.pdf" /> },
  { depth: 3, name: "social-videos.csv", icon: <FileIcon name="social-videos.csv" />, agent: true },
  { depth: 3, name: "teaser.mp4", icon: <FileIcon name="teaser.mp4" /> },
  { depth: 1, name: "reports", icon: <FolderIcon />, expanded: false },
  { depth: 1, name: "site", icon: <RepoFolderIcon />, expanded: false },
  { depth: 1, name: "hero.png", icon: <FileIcon name="hero.png" /> },
];

function SampleTree() {
  return (
    <Tree className="w-[260px]">
      {ROWS.map((row) => (
        <TreeRow
          key={`${row.depth}-${row.name}`}
          depth={row.depth}
          expanded={row.expanded}
          selected={row.selected}
          strong={row.strong}
          icon={row.icon}
          trailing={row.agent ? <TreeAgentDot /> : undefined}
        >
          <span className="truncate">{row.name}</span>
        </TreeRow>
      ))}
    </Tree>
  );
}

/** One side of a theme: the panel carries the theme and its own mode, as the picker's previews do. */
function Side({ theme, mode }: { theme: ColorTheme; mode: GalleryTheme }) {
  return (
    <div data-theme={themeAttribute(theme)} className={cn(mode, "min-w-0 rounded-xl border border-border bg-background px-6 pt-5 pb-8 text-sm text-foreground")}>
      <div className="flex gap-5">
        <div className="rounded-lg bg-sidebar p-1.5">
          <SampleTree />
        </div>
        <div className="flex flex-col items-start gap-3 pt-1">
          <Button size="sm">Send</Button>
          <Button size="sm" variant="outline">
            Share
          </Button>
          <a className="text-sm text-link underline-offset-2 hover:underline" href="#themes">
            Launch plan.md
          </a>
        </div>
      </div>
    </div>
  );
}

export function ThemesGallery() {
  return (
    <div className="flex min-h-screen flex-col gap-8 bg-muted/40 p-8">
      <h1 className="text-lg font-semibold text-foreground">Color themes</h1>
      {COLOR_THEMES.map((theme) => (
        <section key={theme.id} className="flex flex-col gap-2">
          <div className="flex items-baseline gap-2">
            <h2 className="text-md font-semibold text-foreground">{theme.name}</h2>
            <Caption>{theme.note}</Caption>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Side theme={theme.id} mode="light" />
            <Side theme={theme.id} mode="dark" />
          </div>
        </section>
      ))}
    </div>
  );
}
