import { KbdPlatformProvider } from "@otterflo/ui/components/kbd";
import { TooltipProvider } from "@otterflo/ui/components/tooltip";
import { detectPlatform } from "@otterflo/ui/lib/shortcuts";
import { EmptyPagesBoard } from "./empty-pages";
import { BoardPair } from "./gallery-kit";
import { ChoicesBoard, EmptyBoard, PageBoard, PanelBoard, PointingBoard, StatusBoard, ThingsBoard, TimesBoard } from "./parts-boards";
import { ChangesBoard } from "./parts-changes";
import { ConnectBoard } from "./parts-connect";
import { FirstDayBoard } from "./parts-first-day";
import { TasksPage } from "./parts-page";
import { PageRowsBoard } from "./parts-page-rows";
import { PanelItemsBoard } from "./parts-rows";
import { RulesBoard } from "./parts-rules";
import { ThingPageBoard } from "./parts-thing-page";
import "./gallery.css";

export const PARTS_BOARDS = [
  { id: "together", number: "1", title: "A page put together", board: TasksPage, stacked: true },
  { id: "panel", number: "2", title: "Side panel", board: PanelBoard, stacked: false },
  { id: "page", number: "3", title: "Page header and titles", board: PageBoard, stacked: true },
  { id: "status", number: "4", title: "Status", board: StatusBoard, stacked: false },
  { id: "choices", number: "5", title: "Buttons and choices", board: ChoicesBoard, stacked: false },
  { id: "things", number: "6", title: "Things and people", board: ThingsBoard, stacked: false },
  { id: "pointing", number: "7", title: "Pointing and asking", board: PointingBoard, stacked: false },
  { id: "empty", number: "8", title: "Empty pages", board: EmptyBoard, stacked: false },
  { id: "empty-pages", number: "8b", title: "The picture of each empty page", board: EmptyPagesBoard, stacked: true },
  { id: "times", number: "9", title: "Times", board: TimesBoard, stacked: false },
  { id: "panel-items", number: "10", title: "Things in a side panel", board: PanelItemsBoard, stacked: false },
  { id: "changes", number: "11", title: "What a change looks like", board: ChangesBoard, stacked: true },
  { id: "page-rows", number: "12", title: "Rows on a page", board: PageRowsBoard, stacked: true },
  { id: "rules", number: "13", title: "What agents may do", board: RulesBoard, stacked: true },
  { id: "first-day", number: "14", title: "A company's first morning", board: FirstDayBoard, stacked: true },
  { id: "connect", number: "15", title: "Things to add", board: ConnectBoard, stacked: true },
  { id: "thing-page", number: "16", title: "A page about one thing", board: ThingPageBoard, stacked: true },
] as const;

/**
 * Dev only: the parts every page is made of, in every state, light beside dark. The first board puts
 * a page together from them. `docs/design.md`, "Shared parts", says which one is for what.
 */
export function PartsGallery() {
  return (
    <KbdPlatformProvider platform={detectPlatform()}>
      <TooltipProvider>
        <div className="min-h-svh bg-background text-foreground">
          <header className="sticky top-0 z-40 flex min-h-12 items-center gap-4 border-b border-border bg-background px-6">
            <h1 className="text-sm font-semibold">Shared parts</h1>
            <nav className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
              {PARTS_BOARDS.map((board) => (
                <a key={board.id} href={`#${board.id}`} className="hover:text-foreground">
                  {board.title}
                </a>
              ))}
            </nav>
          </header>
          <main className="flex flex-col gap-10 px-6 py-6">
            {PARTS_BOARDS.map(({ id, number, title, board, stacked }) => (
              <BoardPair key={id} id={id} number={number} title={title} board={board} stacked={stacked} />
            ))}
          </main>
        </div>
      </TooltipProvider>
    </KbdPlatformProvider>
  );
}
