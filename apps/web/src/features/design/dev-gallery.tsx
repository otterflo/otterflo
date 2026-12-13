import { parseArtboard, sanitizeArtboard } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import { KeepBar } from "@otterflo/ui/components/keep-bar";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentLogo } from "@/lib/agents";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { BoardPair, Specimen, Stage } from "@/routes/dev/gallery-kit";
import type { DesignActivityEvent } from "./activity/activity-state";
import { AgentBanner } from "./activity/agent-banner";
import { changedLayers, reviewSentence } from "./activity/review-sentence";
import { SETTLE_MS, type BuildPhase } from "./activity/build-state";
import type { FrameLoaderPhase } from "./activity/frame-loaders";
import { useBuildState } from "./activity/use-build";
import { useFrameLoaders } from "./activity/use-frame-loaders";
import { ArtboardLabel, Canvas, type AgentMark, type CanvasArtboardView } from "./canvas/canvas";
import { CanvasController } from "./canvas/canvas-controller";
import type { Viewport } from "./canvas/geometry";
import type { DesignApi } from "./extensions";

/*
 * Development only (`/dev/design-build`, registered only in dev builds): an agent at work in a
 * design. The "is designing" banner, the frame loader beside an artboard's name (working, flat,
 * fading), and the real canvas playing the halftone build from made-up `design.activity` events:
 * the layers the agent writes show as a blue dot screen, then resolve through a growing dot
 * mask. Light and dark, for review and screenshots.
 *
 * Then the agent done: Keep and Rewind under the canvas (First Light, "Design canvas"), its
 * sentence made from the layers that differ, as the design view makes it.
 *
 * For still screenshots of the build, the URL holds it in one phase:
 * `?build=writing` (the dot screen), `?build=settling&at=0.3` (the mask frozen 30% of the way).
 */

const ALEX = { id: "u-alex", name: "Alex Morgan" };
const CLAUDE = { id: "claude-code", name: "Claude Code" };

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: ALEX.id, name: ALEX.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-gallery" },
  workspace: { id: "ws-gallery", name: "Acme", slug: "acme", role: "member" },
};

// The artboard the agent writes: a spring launch post for Acme ------------------------------------

const ARTBOARD = "glry0001";
const FONT = "font-family: Inter, system-ui, sans-serif;";
const root = (inner: string) =>
  `<div data-artboard data-oid="${ARTBOARD}" data-name="Spring launch" data-x="0" data-y="0" style="width: 360px; height: 450px; background: #f6f3ee; display: flex; flex-direction: column; gap: 14px; padding: 28px; ${FONT}">${inner}</div>`;

/** Before the agent: a rough draft. */
const DRAFT = root(
  '<p data-oid="kick01" style="margin: 0; font-size: 13px; font-weight: 600; color: #7a6a58;">Acme</p>' +
    '<h1 data-oid="head01" style="margin: 0; font-size: 30px; line-height: 1.1; color: #8f877d;">Title</h1>' +
    '<p data-oid="body01" style="margin: 0; font-size: 15px; line-height: 1.45; color: #a39b90;">Some words about the launch</p>' +
    '<div data-oid="card01" style="flex: 1; border-radius: 16px; background: #e6dfd5;"></div>',
);

/** After its first call: the title and the line under it, restyled and rewritten. */
const WORDS = root(
  '<p data-oid="kick01" style="margin: 0; font-size: 13px; font-weight: 600; color: #7a6a58;">Acme</p>' +
    '<h1 data-oid="head01" style="margin: 0; font-size: 34px; line-height: 1.05; letter-spacing: -0.02em; color: #1d1a16;">Spring launch</h1>' +
    '<p data-oid="body01" style="margin: 0; font-size: 15px; line-height: 1.45; color: #5c544b;">Light layers for warm days, made to mix and match.</p>' +
    '<div data-oid="card01" style="flex: 1; border-radius: 16px; background: #e6dfd5;"></div>',
);

/** After its second call: the card filled, and a button it made. */
const FINISHED = root(
  '<p data-oid="kick01" style="margin: 0; font-size: 13px; font-weight: 600; color: #7a6a58;">Acme</p>' +
    '<h1 data-oid="head01" style="margin: 0; font-size: 34px; line-height: 1.05; letter-spacing: -0.02em; color: #1d1a16;">Spring launch</h1>' +
    '<p data-oid="body01" style="margin: 0; font-size: 15px; line-height: 1.45; color: #5c544b;">Light layers for warm days, made to mix and match.</p>' +
    '<div data-oid="card01" style="flex: 1; border-radius: 16px; background: linear-gradient(168deg, #bfe0f2 0%, #bfe0f2 38%, #86b99a 38%, #86b99a 58%, #3f7a5d 58%, #3f7a5d 80%, #24463a 80%); display: flex; align-items: flex-end; padding: 14px;">' +
    '<span data-oid="ptag01" style="background: #ffffff; color: #1d1a16; border-radius: 999px; padding: 4px 10px; font-size: 12px; font-weight: 600;">New in</span>' +
    "</div>" +
    '<div data-oid="cta001" style="height: 46px; border-radius: 12px; background: #2f7a55; color: #ffffff; display: flex; align-items: center; justify-content: center; font-size: 15px; font-weight: 600;">Shop the collection</div>',
);

const view = (html: string): CanvasArtboardView => {
  const clean = sanitizeArtboard(html, { id: ARTBOARD }).html;
  return { id: ARTBOARD, tree: parseArtboard(clean, { id: ARTBOARD }), shown: clean };
};
const VIEWS = { draft: view(DRAFT), words: view(WORDS), finished: view(FINISHED) };

const WRITING_OIDS = ["head01", "body01", "card01"];
const ALL_OIDS = ["head01", "body01", "card01", "ptag01", "cta001"];
const NO_BADGES = new Map();
const NO_DESIGNING: ReadonlySet<string> = new Set();
const DESIGNING: ReadonlySet<string> = new Set([ARTBOARD]);
const NOTHING_BUILDS = new Map<string, BuildPhase>();

const event = (partial: Pick<DesignActivityEvent, "status" | "oids" | "tool">): DesignActivityEvent => ({
  type: "design.activity",
  designNodeId: "design-gallery",
  artboard: ARTBOARD,
  agent: CLAUDE,
  person: ALEX,
  runId: "run-gallery",
  at: new Date().toISOString(),
  ...partial,
});

type Hold = { phase: "writing" } | { phase: "settling"; at: number } | null;

/** What the URL asks for: the build held still in one phase, or playing. */
function holdFromUrl(): Hold {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const build = params.get("build");
  if (build === "writing") return { phase: "writing" };
  if (build === "settling") {
    const at = Number(params.get("at") ?? "0.5");
    return { phase: "settling", at: Number.isFinite(at) ? Math.min(1, Math.max(0, at)) : 0.5 };
  }
  return null;
}

// The build, playing from made-up events -----------------------------------------------------------

const CYCLE_MS = 9_000;

/** The agent's two calls, on a loop: events to the build, the artboard's HTML as each call lands. */
function usePlayedBuild(playing: boolean, round: number) {
  const listeners = useRef(new Set<(event: DesignActivityEvent) => void>());
  const subscribe = useCallback((listener: (event: DesignActivityEvent) => void) => {
    listeners.current.add(listener);
    return () => void listeners.current.delete(listener);
  }, []);
  const build = useBuildState(playing, round, subscribe);
  const [shown, setShown] = useState<CanvasArtboardView>(VIEWS.draft);
  const [designing, setDesigning] = useState<ReadonlySet<string>>(NO_DESIGNING);
  const [targets, setTargets] = useState<string[]>([]);

  useEffect(() => {
    if (!playing) return;
    const timers: number[] = [];
    const after = (ms: number, run: () => void) => timers.push(window.setTimeout(run, ms));
    const emit = (partial: Pick<DesignActivityEvent, "status" | "oids" | "tool">) => {
      for (const listener of listeners.current) listener(event(partial));
    };
    const cycle = () => {
      setShown(VIEWS.draft);
      setDesigning(NO_DESIGNING);
      setTargets([]);
      // Call one: restyle and rewrite the title and the line under it.
      after(700, () => {
        setDesigning(DESIGNING);
        setTargets(["head01", "body01"]);
        emit({ status: "started", oids: ["head01", "body01"], tool: "design_update_styles" });
      });
      after(2_200, () => emit({ status: "done", oids: ["head01", "body01"], tool: "design_update_styles" }));
      after(2_400, () => setShown(VIEWS.words));
      // Call two: fill the card, and make a button.
      after(3_600, () => {
        setTargets(["card01"]);
        emit({ status: "started", oids: ["card01"], tool: "design_write_html" });
      });
      after(5_200, () => emit({ status: "done", oids: ["ptag01", "cta001"], tool: "design_write_html" }));
      after(5_400, () => setShown(VIEWS.finished));
      // It moves on: the sea lies flat, then fades.
      after(6_200, () => {
        setDesigning(NO_DESIGNING);
        setTargets([]);
      });
    };
    cycle();
    const loop = window.setInterval(cycle, CYCLE_MS);
    return () => {
      window.clearInterval(loop);
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [playing, round]);

  return { build, shown, designing, targets };
}

function BuildCanvas({ hold }: { hold: Hold }) {
  const controller = useMemo(() => new CanvasController(), []);
  const [viewport, setViewport] = useState<Viewport>({ x: 28, y: 100, zoom: 0.68 });
  const [round, setRound] = useState(0);
  const played = usePlayedBuild(hold === null, round);
  const frameLoaders = useFrameLoaders(hold ? DESIGNING : played.designing);

  const held = useMemo(() => {
    if (!hold) return null;
    const oids = hold.phase === "writing" ? WRITING_OIDS : ALL_OIDS;
    return new Map<string, BuildPhase>(oids.map((oid) => [oid, hold.phase]));
  }, [hold]);
  const buildOf = useCallback(
    (artboard: string) => (held ? (artboard === ARTBOARD ? held : NOTHING_BUILDS) : played.build.phasesOf(artboard)),
    [held, played.build],
  );
  // Held settling: the mask stands still at `at` of the way, for a screenshot.
  const css =
    hold?.phase === "settling"
      ? `[data-otterflo-build="settling"] { animation-play-state: paused !important; animation-delay: -${((SETTLE_MS / 1000) * hold.at).toFixed(3)}s !important; }`
      : "";
  const shown = hold ? (hold.phase === "writing" ? VIEWS.draft : VIEWS.finished) : played.shown;
  const targets = hold ? (hold.phase === "writing" ? WRITING_OIDS : []) : played.targets;
  const agents: AgentMark[] = targets.length > 0 ? [{ artboard: ARTBOARD, oids: targets, name: CLAUDE.name }] : [];
  const designing = hold ? true : played.designing.size > 0;

  return (
    <div className="flex flex-col gap-3">
      <Stage height={480} className="bg-muted">
        <div className="flex h-full">
          <Canvas
            controller={controller}
            api={{} as DesignApi}
            artboards={[shown]}
            css={css}
            view={viewport}
            setView={setViewport}
            selection={{ artboard: null, oids: [] }}
            select={() => {}}
            tool="move"
            setTool={() => {}}
            readOnly
            apply={() => null}
            editing={null}
            setEditing={() => {}}
            panning={false}
            canvasClicks={[]}
            overlays={[]}
            agents={agents}
            badges={NO_BADGES}
            frameLoaders={frameLoaders}
            buildOf={buildOf}
            onArtboardDrawn={hold ? undefined : played.build.drawn}
            createArtboard={() => {}}
            layoutKey={0}
          />
        </div>
        {designing ? (
          <div className="pointer-events-none absolute inset-x-3 top-3 z-10">
            <AgentBanner text="Claude Code is designing" onStop={() => {}} stopping={false} />
          </div>
        ) : null}
      </Stage>
      {hold ? null : (
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <Button variant="outline" size="sm" onClick={() => setRound((value) => value + 1)}>
            Replay
          </Button>
          Two calls, every {CYCLE_MS / 1000} s: the title and its line, then the card and a new button.
        </div>
      )}
    </div>
  );
}

// The boards -----------------------------------------------------------------------------------------

function BannerBoard() {
  return (
    <div className="flex flex-col gap-6">
      <Specimen label="Working, with Stop (Esc)">
        <div className="w-[560px]">
          <AgentBanner text="Claude Code is designing" onStop={() => {}} stopping={false} />
        </div>
      </Specimen>
      <Specimen label="Stopping">
        <div className="w-[560px]">
          <AgentBanner text="Claude Code is designing" onStop={() => {}} stopping />
        </div>
      </Specimen>
      <Specimen label="Two agents, for someone who can't stop them">
        <div className="w-[560px]">
          <AgentBanner text="Claude Code and Otterflo are designing" onStop={null} stopping={false} />
        </div>
      </Specimen>
    </div>
  );
}

/** An artboard's corner on a strip of canvas, with its label over it. */
function LabelSpecimen({ label, loader, isNew = false, className }: { label: string; loader: FrameLoaderPhase | null; isNew?: boolean; className?: string }) {
  return (
    <Specimen label={label}>
      <div className={`relative h-[92px] w-[250px] overflow-hidden rounded-lg bg-muted dark:bg-sidebar ${className ?? ""}`}>
        <div className="absolute top-[52px] left-4 h-16 w-[218px] rounded-t-sm bg-white shadow-xs" />
        <ArtboardLabel
          artboard={ARTBOARD}
          name="Spring launch"
          selected={false}
          loader={loader}
          isNew={isNew}
          size={{ width: 1080, height: 1350 }}
          style={{ left: 16, top: 48, maxWidth: 218, transform: "translateY(-100%)" }}
        />
      </div>
    </Specimen>
  );
}

function LabelBoard() {
  return (
    <div className="flex flex-wrap gap-6">
      <LabelSpecimen label="Working: the sea moves" loader="working" />
      <LabelSpecimen label="It moved on: flat and gray" loader="flat" />
      <LabelSpecimen label="Then it fades (halfway)" loader="flat" className="[&_[data-frame-loader]]:opacity-40" />
      <LabelSpecimen label="Gone: one the agent made" loader={null} isNew />
      <LabelSpecimen label="Quiet: its name and size" loader={null} />
    </div>
  );
}

function BuildBoard() {
  const hold = useMemo(holdFromUrl, []);
  const caption =
    hold?.phase === "writing"
      ? "Held: the layers being written, as a blue dot screen"
      : hold?.phase === "settling"
        ? `Held: resolving through the growing dot mask, ${Math.round(hold.at * 100)}% of the way`
        : "Playing from made-up design.activity events";
  return (
    <Specimen label={caption}>
      <BuildCanvas hold={hold} />
    </Specimen>
  );
}

// Keep and Rewind under the canvas --------------------------------------------------------------------

const OTTERFLO = { id: "otterflo", name: "Otterflo" };
const POST = "lnchpost";
const post = (headline: string, extra = "") =>
  `<div data-artboard data-oid="${POST}" data-name="01 Launch post" data-x="0" data-y="0" style="width: 676px; height: 424px; background: #23392f; position: relative; ${FONT}">` +
  '<p data-oid="brand1" data-name="Hearth &amp; Co." style="position: absolute; left: 42px; top: 34px; margin: 0; font-size: 18px; font-weight: 500; color: #fff7e7;">Hearth &amp; Co.</p>' +
  `<h1 data-oid="head01" data-name="Headline" style="position: absolute; left: 42px; top: 140px; width: 330px; margin: 0; font-size: 52px; line-height: 1.02; letter-spacing: -0.03em; font-weight: 500; color: #fff7e7;">${headline}</h1>` +
  '<p data-oid="foot01" data-name="Collection" style="position: absolute; left: 44px; bottom: 34px; margin: 0; font-size: 15px; color: #fff7e7;">The winter collection · December 15</p>' +
  '<div data-oid="star01" data-name="Folded star" style="position: absolute; right: -70px; top: 52px; width: 320px; height: 320px; border-radius: 48px; transform: rotate(45deg); background: #e9875f;"></div>' +
  extra +
  "</div>";
const POST_BEFORE = post("Gifts for everyone");
const POST_AFTER = post("Home for the holidays");
const POST_SEVERAL = post(
  "Home for the holidays",
  '<span data-oid="badge1" data-name="Badge" style="position: absolute; left: 42px; top: 80px; padding: 4px 10px; border-radius: 999px; background: #fff7e7; color: #23392f; font-size: 12px; font-weight: 600;">New in</span>',
);

const postTree = (html: string) => parseArtboard(sanitizeArtboard(html, { id: POST }).html, { id: POST });
const postView = (html: string): CanvasArtboardView => {
  const clean = sanitizeArtboard(html, { id: POST }).html;
  return { id: POST, tree: parseArtboard(clean, { id: POST }), shown: clean };
};

function ReviewCanvas() {
  const controller = useMemo(() => new CanvasController(), []);
  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 44, zoom: 0.72 });
  const [selection, setSelection] = useState({ artboard: POST as string | null, oids: ["head01"] });
  const [waiting, setWaiting] = useState(true);
  const frameLoaders = useFrameLoaders(NO_DESIGNING);
  const shown = useMemo(() => postView(POST_AFTER), []);
  const sentence = useMemo(
    () => reviewSentence({ agent: OTTERFLO.name, created: [], layers: changedLayers(postTree(POST_BEFORE), postTree(POST_AFTER)) }),
    [],
  );
  return (
    <Stage height={500} className="bg-muted dark:bg-sidebar">
      <ShortcutScope className="flex h-full">
        <Canvas
          controller={controller}
          api={{} as DesignApi}
          artboards={[shown]}
          css=""
          view={viewport}
          setView={setViewport}
          selection={selection}
          select={(next) => setSelection({ artboard: next.artboard, oids: next.oids })}
          tool="move"
          setTool={() => {}}
          readOnly
          apply={() => null}
          editing={null}
          setEditing={() => {}}
          panning={false}
          canvasClicks={[]}
          overlays={[]}
          agents={[]}
          badges={NO_BADGES}
          frameLoaders={frameLoaders}
          buildOf={() => NOTHING_BUILDS}
          createArtboard={() => {}}
          layoutKey={0}
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex flex-col items-center gap-2">
          {waiting ? (
            <KeepBar
              layout="card"
              className="pointer-events-auto w-[calc(100%-2rem)]"
              agent={<AgentLogo agent={{ id: OTTERFLO.id, logo: OTTERFLO.id }} size={24} builtInMark="sparkle" />}
              count={1}
              summary={sentence}
              onRewind={() => setWaiting(false)}
              onKeep={() => setWaiting(false)}
            />
          ) : (
            <Button variant="outline" size="sm" className="pointer-events-auto" onClick={() => setWaiting(true)}>
              Show the change again
            </Button>
          )}
        </div>
      </ShortcutScope>
    </Stage>
  );
}

function ReviewBoard() {
  const several = useMemo(
    () => reviewSentence({ agent: "Claude Code", created: [], layers: changedLayers(postTree(POST_BEFORE), postTree(POST_SEVERAL)) }),
    [],
  );
  const noop = () => {};
  return (
    <div className="flex flex-col gap-6">
      <Specimen label="One layer changed: its name in the sentence, Rewind and Keep (⌘⌫, ⌘↵)">
        <ReviewCanvas />
      </Specimen>
      <Specimen label="Another agent, several layers: its logo, a count, the arrows for more than one artboard">
        <ShortcutScope className="flex">
          <KeepBar
            layout="card"
            agent={<AgentLogo agent={{ id: "claude-code", logo: "claude-code" }} size={24} builtInMark="sparkle" />}
            count={2}
            summary={several}
            onPrevious={noop}
            onNext={noop}
            onRewind={noop}
            onKeep={noop}
          />
        </ShortcutScope>
      </Specimen>
      <Specimen label="Before the old version loads, or when it can't tell; Keep at work">
        <div className="w-[480px]">
          <KeepBar layout="card" count={1} summary={reviewSentence({ agent: OTTERFLO.name, created: [], layers: null })} onRewind={noop} onKeep={noop} keeping />
        </div>
      </Specimen>
    </div>
  );
}

export function DesignBuildGallery() {
  return (
    <ActiveWorkspaceContext value={ACTIVE}>
      <div className="min-h-svh bg-muted/40 px-8 py-8">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-10">
          <h1 className="text-lg font-semibold">An agent designing: the banner, the frame loader and the halftone build</h1>
          <div data-shot="banner">
            <BoardPair id="banner" number="01" title="The banner over the canvas" board={BannerBoard} />
          </div>
          <div data-shot="label">
            <BoardPair id="label" number="02" title="The frame loader beside an artboard's name" board={LabelBoard} />
          </div>
          <div data-shot="build">
            <BoardPair id="build" number="03" title="The halftone build on the canvas" board={BuildBoard} />
          </div>
          <div data-shot="review">
            <BoardPair id="review" number="04" title="Keep and Rewind under the canvas" board={ReviewBoard} />
          </div>
        </div>
      </div>
    </ActiveWorkspaceContext>
  );
}
