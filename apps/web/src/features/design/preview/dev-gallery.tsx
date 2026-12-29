import { parseArtboard, sanitizeArtboard } from "@otterflo/design";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { useMemo } from "react";
import { BoardPair, Specimen } from "@/routes/dev/gallery-kit";
import { AgentBanner } from "../activity/agent-banner";
import type { BuildPhase } from "../activity/build-state";
import type { FrameLoaderPhase } from "../activity/frame-loaders";
import type { DesignBuild } from "../activity/use-build";
import type { AgentMark } from "../canvas/canvas";
import type { CanvasArtboard } from "../extensions";
import { DesignPreviewView } from "./design-preview";

/*
 * Development only (`/dev/design-preview`, registered only in dev builds): a design's preview, as
 * Search's preview pane shows a design result (contracts/design.md, "Where a design opens"); on
 * its own it has Open in Designs. Made-up artboards for Acme, drawn by the canvas's own artboard
 * host: quiet, with an agent at work (banner, the sea beside its artboard, its layers outlined,
 * the build's dot screen), with more artboards than the plate shows, and empty. Light and dark,
 * for review and screenshots.
 */

const FONT = "font-family: Inter, system-ui, sans-serif;";

/** An artboard as the canvas holds it, from HTML at its real size. */
function artboard(id: string, name: string, width: number, height: number, inner: string, style = ""): CanvasArtboard {
  const html = `<div data-artboard data-oid="${id}" data-name="${name}" data-x="0" data-y="0" style="width: ${width}px; height: ${height}px; display: flex; flex-direction: column; ${FONT} ${style}">${inner}</div>`;
  const clean = sanitizeArtboard(html, { id }).html;
  return { id, nodeId: `node-${id}`, version: 1, html: clean, tree: parseArtboard(clean, { id }) };
}

const POST = artboard(
  "post0001",
  "Feed 4:5",
  1080,
  1350,
  '<p data-oid="kick01" style="margin: 0; font-size: 40px; font-weight: 600; color: #7a6a58;">Acme</p>' +
    '<h1 data-oid="head01" style="margin: 0; font-size: 112px; line-height: 1.02; letter-spacing: -0.03em; color: #1d1a16;">Spring launch</h1>' +
    '<p data-oid="body01" style="margin: 0; font-size: 46px; line-height: 1.35; color: #5c544b;">Light layers for warm days, made to mix and match.</p>' +
    '<div data-oid="card01" style="flex: 1; border-radius: 48px; background: linear-gradient(168deg, #bfe0f2 0%, #bfe0f2 38%, #86b99a 38%, #86b99a 58%, #3f7a5d 58%, #3f7a5d 80%, #24463a 80%);"></div>' +
    '<div data-oid="cta001" style="height: 132px; border-radius: 36px; background: #2f7a55; color: #ffffff; display: flex; align-items: center; justify-content: center; font-size: 44px; font-weight: 600;">Shop the collection</div>',
  "gap: 40px; padding: 80px; background: #f6f3ee;",
);

const STORY = artboard(
  "story001",
  "Story 9:16",
  1080,
  1920,
  '<div data-oid="sky001" style="flex: 1; border-radius: 56px; background: linear-gradient(180deg, #fbd7b4 0%, #f7efe2 60%);"></div>' +
    '<h1 data-oid="head02" style="margin: 0; font-size: 120px; line-height: 1.02; letter-spacing: -0.03em; color: #1d1a16;">Know the trail before you go.</h1>' +
    '<p data-oid="body02" style="margin: 0; font-size: 48px; line-height: 1.35; color: #5c544b;">Fresh reports from hikers who were just there.</p>',
  "gap: 48px; padding: 88px; background: #fffaf3;",
);

const WIDE = artboard(
  "wide0001",
  "LinkedIn 1.91:1",
  1200,
  627,
  '<div data-oid="copy03" style="display: flex; flex-direction: column; gap: 24px; width: 560px;">' +
    '<h1 data-oid="head03" style="margin: 0; font-size: 64px; line-height: 1.05; letter-spacing: -0.02em; color: #ffffff;">Spring launch</h1>' +
    '<p data-oid="body03" style="margin: 0; font-size: 28px; line-height: 1.4; color: #c9d8ff;">Light layers for warm days.</p></div>' +
    '<div data-oid="card03" style="flex: 1; border-radius: 32px; background: #86b99a;"></div>',
  "flex-direction: row; gap: 56px; padding: 72px; background: #1f2a44;",
);

const square = (index: number) =>
  artboard(
    `sq${String(index).padStart(6, "0")}`,
    `Square ${index}`,
    1080,
    1080,
    `<h1 data-oid="hsq${String(index).padStart(3, "0")}" style="margin: 0; font-size: 96px; line-height: 1.05; color: #1d1a16;">Post ${index}</h1>`,
    `padding: 80px; background: ${["#f6f3ee", "#e8f1ec", "#eef0fb", "#fbefe8"][index % 4]};`,
  );

const NOTHING = new Map<string, BuildPhase>();
const quiet: DesignBuild = { phasesOf: () => NOTHING, drawn: () => undefined };
const NO_LOADERS = new Map<string, FrameLoaderPhase>();

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const SAM = { userId: "u-sam", name: "Sam Taylor", agent: null };
const CLAUDE_FOR_ALEX = { userId: "u-alex", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } };

function Preview(props: Partial<Parameters<typeof DesignPreviewView>[0]> & { artboards: readonly CanvasArtboard[] }) {
  return (
    <ShortcutScope className="flex h-[520px] w-full flex-col rounded-lg border border-border bg-background pt-4">
      <DesignPreviewView
        name="Spring launch posts"
        count={props.artboards.length}
        loaded
        css=""
        assetUrl={() => undefined}
        build={quiet}
        frameLoaders={NO_LOADERS}
        marks={[]}
        banner={null}
        change={{ at: ago(120), by: SAM }}
        comments={{ open: 2, resolved: 1 }}
        onOpen={() => undefined}
        {...props}
      />
    </ShortcutScope>
  );
}

function QuietBoard() {
  return (
    <Specimen label="Selected in Files: the covers, who changed it last, its comments, Open in Designs (⌘↵)">
      <Preview artboards={[POST, STORY, WIDE]} />
    </Specimen>
  );
}

function WorkingBoard() {
  // The agent writes the story: its headline and line build as a dot screen, outlined in the design mark's blue.
  const writing = useMemo(() => new Map<string, BuildPhase>([["head02", "writing"], ["body02", "writing"]]), []);
  const build = useMemo<DesignBuild>(() => ({ phasesOf: (id) => (id === STORY.id ? writing : NOTHING), drawn: () => undefined }), [writing]);
  const loaders = useMemo(() => new Map<string, FrameLoaderPhase>([[STORY.id, "working"]]), []);
  const marks = useMemo<AgentMark[]>(() => [{ artboard: STORY.id, oids: ["head02", "body02"], name: "Claude Code" }], []);
  return (
    <Specimen label="An agent at work, as the canvas shows it: the banner with Stop, the sea beside its artboard, its layers outlined, the build">
      <Preview
        artboards={[POST, STORY, WIDE]}
        build={build}
        frameLoaders={loaders}
        marks={marks}
        banner={<AgentBanner text="Claude Code is designing" onStop={() => undefined} stopping={false} />}
        change={{ at: ago(0), by: CLAUDE_FOR_ALEX }}
        comments={{ open: 0, resolved: 0 }}
      />
    </Specimen>
  );
}

function ManyBoard() {
  return (
    <Specimen label="More than the plate shows: the first six, then how many more">
      <Preview artboards={[POST, STORY, WIDE, square(1), square(2), square(3), square(4), square(5)]} />
    </Specimen>
  );
}

function EmptyBoard() {
  return (
    <div className="flex flex-col gap-6">
      <Specimen label="A design with no artboards yet">
        <Preview artboards={[]} change={{ at: ago(4), by: SAM }} comments={{ open: 0, resolved: 0 }} />
      </Specimen>
      <Specimen label="Still reading its artboards">
        <Preview artboards={[]} count={3} loaded={false} comments={null} />
      </Specimen>
    </div>
  );
}

export function DesignPreviewGallery() {
  return (
    <div className="min-h-svh bg-muted/40 px-8 py-8">
      <div className="mx-auto flex max-w-[1400px] flex-col gap-10">
        <h1 className="text-lg font-semibold">A design's preview, as Search's preview pane shows it</h1>
        <div data-shot="quiet">
          <BoardPair id="quiet" number="01" title="The preview" board={QuietBoard} />
        </div>
        <div data-shot="working">
          <BoardPair id="working" number="02" title="An agent at work" board={WorkingBoard} />
        </div>
        <div data-shot="many">
          <BoardPair id="many" number="03" title="Many artboards" board={ManyBoard} />
        </div>
        <div data-shot="empty">
          <BoardPair id="empty" number="04" title="Empty and loading" board={EmptyBoard} />
        </div>
      </div>
    </div>
  );
}
