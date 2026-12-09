import type { ReactNode } from "react";
import { Tree, TreeRow } from "@otterflo/ui/components/tree";
import { cn } from "@otterflo/ui/lib/utils";
import { MarkerBarsPreview } from "@/features/files/editor/marker-bar";
import { DesignIcon, FileIcon, FolderIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { NodeIcon } from "@/features/files/node-icon";
import { PAGE_SURFACE } from "@/features/files/editor/page/page-editor";
import "@/features/files/editor/page/page.css";
import { MemoryChipView } from "./comment-chip";

/*
 * Development only (`/dev/memory-skills`): skills and memory files where Files shows them (Paper
 * "Skills · In the tree and in Finder", 3YSN-0, and "Memory · MEMORY.md in the editor", 3X9H-0),
 * light and dark, on fixtures: a skill folder as one item with the wand, MEMORY.md with the
 * bookmark, the bars above the files, and a memory file's page with its chips.
 */

type Row = { depth: number; name: string; icon: ReactNode; expanded?: boolean; selected?: boolean; strong?: boolean };

const ROWS: Row[] = [
  { depth: 0, name: "Fernway", icon: <TeamFolderSquare team={{ name: "Fernway", color: "orange" }} size={16} />, expanded: true, strong: true },
  { depth: 1, name: "Projects", icon: <NodeIcon name="Projects" role="projects" />, expanded: true },
  { depth: 2, name: "Spring launch", icon: <NodeIcon name="Spring launch" role="projectFolder" />, expanded: true },
  { depth: 3, name: "App screens", icon: <DesignIcon /> },
  { depth: 3, name: "MEMORY.md", icon: <NodeIcon name="MEMORY.md" role="memory" /> },
  { depth: 1, name: "docs", icon: <FolderIcon />, expanded: false },
  { depth: 1, name: "Skills", icon: <FolderIcon />, expanded: true },
  { depth: 2, name: "Launch email", icon: <NodeIcon name="Launch email" role="skill" />, selected: true },
  { depth: 2, name: "App Store screenshots", icon: <NodeIcon name="App Store screenshots" role="skill" /> },
  { depth: 1, name: "AGENTS.md", icon: <FileIcon name="AGENTS.md" /> },
  { depth: 1, name: "MEMORY.md", icon: <NodeIcon name="MEMORY.md" role="memory" /> },
  { depth: 0, name: "Hearth & Co.", icon: <TeamFolderSquare team={{ name: "Hearth & Co.", color: "red" }} size={16} />, strong: true, expanded: false },
];

function SampleTree() {
  return (
    <Tree className="w-[260px]">
      {ROWS.map((row) => (
        <TreeRow key={`${row.depth}-${row.name}`} depth={row.depth} expanded={row.expanded} selected={row.selected} strong={row.strong} icon={row.icon}>
          <span className="truncate">{row.name}</span>
        </TreeRow>
      ))}
    </Tree>
  );
}

/** Fernway's MEMORY.md as the page editor shows it: the facts, a chip in place of each comment, Past after. */
function MemoryPage() {
  return (
    <div className="otterflo-page @container/page">
      <div className={cn(PAGE_SURFACE, "pb-10")}>
        <div className="page-prose">
          <h1>What Otterflo remembers</h1>
          <ul>
            <li>
              <p>
                Launch day is December 29, 2026.
                <MemoryChipView icon="run" label="Claude Code's run on FERN-2 · since today" />
              </p>
            </li>
            <li>
              <p>
                Jordan Carter signs off on every trail photo.
                <MemoryChipView icon="chat" label="Fernway trail report ideas · since today" />
              </p>
            </li>
            <li>
              <p>
                Photo credits always name the photographer.
                <MemoryChipView icon="file" label="Launch plan.md · since Nov 20" />
              </p>
            </li>
            <li>
              <p>Trail photos are shot in natural light, never with flash.</p>
            </li>
          </ul>
          <h2>Past</h2>
          <ul>
            <li>
              <p>
                Launch day is December 15, 2026.
                <MemoryChipView icon="file" label="Launch plan.md · Nov 2 to Dec 8" />
              </p>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}

function Side({ dark }: { dark: boolean }) {
  return (
    <div className={cn(dark ? "dark" : "light", "flex flex-col gap-6 rounded-lg border border-border bg-background p-5 text-foreground")}>
      <div className="flex gap-6">
        <div className="rounded-lg bg-sidebar py-2">
          <SampleTree />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <span className="text-xs text-muted-foreground">The bars above a memory file and a skill's SKILL.md</span>
          <MarkerBarsPreview />
        </div>
      </div>
      <div className="rounded-lg border border-border">
        <MarkerBarsPreview only="memory" className="px-7 pt-3" />
        <MemoryPage />
      </div>
    </div>
  );
}

export function MemorySkillsGallery() {
  return (
    <div className="min-h-svh bg-muted/40 px-8 py-8">
      <div className="flex gap-6">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="text-xs text-muted-foreground">Light</span>
          <Side dark={false} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="text-xs text-muted-foreground">Dark</span>
          <Side dark />
        </div>
      </div>
    </div>
  );
}
