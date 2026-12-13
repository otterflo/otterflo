import * as React from "react";
import { KbdPlatformProvider } from "@otterflo/ui/components/kbd";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { TooltipProvider } from "@otterflo/ui/components/tooltip";
import { detectPlatform, type ShortcutPlatform } from "@otterflo/ui/lib/shortcuts";
import { ActionsBoard } from "./board-actions";
import { DataBoard } from "./board-data";
import { FoundationsBoard } from "./board-foundations";
import { NavigationBoard } from "./board-navigation";
import { OverlaysBoard } from "./board-overlays";
import { PiecesBoard } from "./board-pieces";
import { TasksBoard } from "./board-tasks";
import { BoardPair } from "./gallery-kit";
import "./gallery.css";

export const BOARDS = [
  { id: "foundations", number: "00", title: "Foundations", board: FoundationsBoard },
  { id: "actions", number: "01", title: "Actions and forms", board: ActionsBoard },
  { id: "data", number: "02", title: "Data display", board: DataBoard },
  { id: "navigation", number: "03", title: "Navigation and layout", board: NavigationBoard },
  { id: "overlays", number: "04", title: "Overlays", board: OverlaysBoard },
  { id: "pieces", number: "05", title: "Otterflo pieces", board: PiecesBoard },
  { id: "tasks", number: "07", title: "Tasks", board: TasksBoard },
] as const;

/**
 * Dev only: every component in packages/ui, light and dark side by side, in the order of the
 * Paper component boards ("Otterflo — Design", Components page), for comparison.
 */
export function ComponentsGallery() {
  const [platform, setPlatform] = React.useState<ShortcutPlatform>(detectPlatform);
  return (
    <KbdPlatformProvider platform={platform}>
      <TooltipProvider>
        <div className="min-h-svh bg-background text-foreground">
          <header className="sticky top-0 z-40 flex h-12 items-center gap-4 border-b border-border bg-background/95 px-6 backdrop-blur">
            <span className="text-sm font-semibold">Components</span>
            <nav className="flex items-center gap-3 text-xs text-muted-foreground">
              {BOARDS.map((board) => (
                <a key={board.id} href={`#${board.id}`} className="hover:text-foreground">
                  {board.number} {board.title}
                </a>
              ))}
            </nav>
            <span className="flex-1" />
            <span className="text-xs text-muted-foreground">Key chips</span>
            <Tabs value={platform} onValueChange={(value) => setPlatform(value as ShortcutPlatform)}>
              <TabsList>
                <TabsTrigger value="mac">Mac</TabsTrigger>
                <TabsTrigger value="other">Windows</TabsTrigger>
              </TabsList>
            </Tabs>
          </header>
          <main className="flex flex-col gap-10 px-6 py-6">
            {BOARDS.map((board) => (
              <BoardPair key={board.id} id={board.id} number={board.number} title={board.title} board={board.board} />
            ))}
          </main>
        </div>
      </TooltipProvider>
    </KbdPlatformProvider>
  );
}
