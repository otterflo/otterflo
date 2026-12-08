import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { designDisplayName } from "@otterflo/design";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { Button } from "@otterflo/ui/components/button";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Comment01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { authorLabel } from "@/lib/storage/authors";
import type { Author } from "@/lib/storage/types";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { descendantIds, type TreeNode } from "@/lib/tree/tree-state";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { Breadcrumb } from "@/features/files/editor/file-bar";
import { timeAgo } from "@/features/tasks/format";
import { AgentBanner } from "../activity/agent-banner";
import type { FrameLoaderPhase } from "../activity/frame-loaders";
import { useDesignActivity } from "../activity/use-activity";
import { useDesignBuild, type DesignBuild } from "../activity/use-build";
import { useFrameLoaders } from "../activity/use-frame-loaders";
import { ArtboardHost } from "../canvas/artboard-host";
import { withAssetUrls } from "../canvas/artboard-html";
import { AgentOutline, ArtboardLabel, type AgentMark } from "../canvas/canvas";
import { CanvasController } from "../canvas/canvas-controller";
import type { Rect } from "../canvas/geometry";
import { commentKeys, commentsQuery } from "../comments/api";
import { subscribeDesignEvents } from "../comments/design-events";
import { countsLabel, type ThreadCounts } from "../comments/threads";
import type { CanvasArtboard } from "../extensions";
import { useDesign } from "../use-design";
import { coverLayout, coverSize, lastDesignChange } from "./preview-model";

/*
 * A design's preview (W136's covers): Search's preview pane shows a design result with it
 * (contracts/design.md, "Where a design opens"). Its first artboards are drawn the way the canvas
 * draws them (the same artboard host, sanitized HTML, kit and assets) and follow every change;
 * then its name, how many artboards it has, who changed it last, its open comments, and, on its
 * own, Open in Design (⌘↵, or a double click on the plate). While an agent works in it, the plate
 * shows it as the canvas does (W106): the banner with the halftone sea and Stop, the sea beside
 * the artboard it writes, its layers outlined in the agent blue with its cursor, and the halftone build.
 * Nothing is edited or saved here.
 */

const noop = () => undefined;

export function DesignPreview({
  node,
  embedded = false,
}: {
  node: TreeNode;
  /** Inside a pane that has its own header and Open (Search's): the plate and the facts only. */
  embedded?: boolean;
}) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const tree = useTreeState();
  const agents = useAgentActivity();
  // The design read as the canvas reads it. Nothing edits it here, so nothing saves.
  const { state, design, css, files } = useDesign(node);
  const activity = useDesignActivity(node.id);
  const build = useDesignBuild(node.id, state.loaded);
  const comments = useQuery(commentsQuery(workspace.id, node.id));

  // New, resolved and deleted comments arrive on the design's stream: the count follows.
  useEffect(
    () =>
      subscribeDesignEvents(workspace.id, node.id, (event) => {
        if (event.type === "design.comment") void queryClient.invalidateQueries({ queryKey: commentKeys.list(workspace.id, node.id) });
      }),
    [workspace.id, node.id, queryClient],
  );

  // The artboard each agent writes now, or wrote last while its run is still at it.
  const designing = useMemo(
    () => new Set(activity.runs.flatMap((each) => ((each.current ?? each.last)?.artboard ? [(each.current ?? each.last)!.artboard!] : []))),
    [activity.runs],
  );
  const frameLoaders = useFrameLoaders(designing);
  // An agent writing the design's files with no design events (a file tool, say) is working too.
  const writing = useMemo(() => agents.nodes.has(node.id) || descendantIds(tree, node.id).some((id) => agents.nodes.has(id)), [agents.nodes, tree, node.id]);
  const banner = activity.banner ?? (writing ? "An agent is working on this" : null);
  const marks = useMemo<AgentMark[]>(
    () => activity.targets.map((target) => ({ artboard: target.artboard, oids: target.oids, name: target.run.agent.name })),
    [activity.targets],
  );
  const change = useMemo(() => lastDesignChange(tree, node.id), [tree, node.id]);
  const open = () => void navigate(at.design(node));

  // Esc stops the agent, as on the canvas (the banner's Stop shows the key).
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || !activity.stop) return;
    event.preventDefault();
    activity.stop();
  };

  return (
    <div className={cn("flex flex-col", !embedded && "min-h-0 flex-1")} onKeyDown={onKeyDown}>
      {embedded ? null : <Breadcrumb node={node} className="pr-3 pl-4" />}
      <DesignPreviewView
        embedded={embedded}
        name={designDisplayName(node.name)}
        artboards={state.artboards}
        count={files.artboards.length}
        loaded={state.loaded}
        css={css}
        assetUrl={design.assetUrl}
        build={build}
        frameLoaders={frameLoaders}
        marks={marks}
        banner={banner ? <AgentBanner text={banner} onStop={activity.banner ? activity.stop : null} stopping={activity.stopping} /> : null}
        change={change}
        comments={comments.data?.counts ?? null}
        onOpen={embedded ? undefined : open}
      />
    </div>
  );
}

/**
 * The preview itself, from what the data side read (and the dev gallery's made-up designs,
 * ./dev-gallery.tsx): the plate, then the design's facts and Open in Design.
 */
export function DesignPreviewView({
  embedded = false,
  name,
  artboards,
  count,
  loaded,
  css,
  assetUrl,
  build,
  frameLoaders,
  marks,
  banner,
  change,
  comments,
  onOpen,
}: {
  /** Without its own padding and scrolling, inside a pane (Search's). */
  embedded?: boolean;
  name: string;
  /** The artboards read so far, in the canvas's order. */
  artboards: readonly CanvasArtboard[];
  /** How many artboards the design has, read or not. */
  count: number;
  loaded: boolean;
  css: string;
  assetUrl: (name: string) => string | undefined;
  build: DesignBuild;
  frameLoaders: ReadonlyMap<string, FrameLoaderPhase>;
  marks: readonly AgentMark[];
  /** The agent banner while an agent works in the design, else null. */
  banner: ReactNode;
  change: { at: string; by: Author } | null;
  comments: ThreadCounts | null;
  /** Open in Design, its main action; without it (inside Search's pane, which has its own Open) none. */
  onOpen?: () => void;
}) {
  return (
    <div className={cn("flex flex-col items-center", !embedded && "min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-10")}>
      <div className="flex w-full max-w-[880px] flex-col gap-3.5">
        <Plate
          label={name}
          artboards={artboards}
          loaded={loaded}
          css={css}
          assetUrl={assetUrl}
          build={build}
          frameLoaders={frameLoaders}
          marks={marks}
          banner={banner}
          onOpen={onOpen}
        />
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 className="truncate text-sm font-semibold text-foreground">{name}</h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="tabular-nums">{count === 1 ? "1 artboard" : `${count} artboards`}</span>
              {change ? <LastChange by={change.by} at={change.at} /> : null}
              {comments ? (
                <span className="flex items-center gap-1">
                  <HugeiconsIcon icon={Comment01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
                  <span className="sr-only">Comments:</span>
                  {countsLabel(comments)}
                </span>
              ) : null}
            </div>
          </div>
          {onOpen ? (
            <Button shortcut="mod+enter" onClick={onOpen}>
              Open in Design
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Who changed the design last, and when: an agent with its sparkle, a person with their initial. */
function LastChange({ by, at: when }: { by: Author; at: string }) {
  const label = authorLabel(by);
  return (
    <span className="flex min-w-0 items-center gap-1.5" title={new Date(when).toLocaleString()}>
      {by.agent ? (
        <AgentTile size="xs" />
      ) : (
        <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded-full border border-border bg-background text-[9px] leading-3 font-semibold text-foreground">
          {by.name.trim().charAt(0).toUpperCase() || "?"}
        </span>
      )}
      <span className="truncate">
        {label} · {timeAgo(when)}
      </span>
    </span>
  );
}

/**
 * The plate: the artboards drawn at one scale, each with its name over it, and the agents at
 * work. The artboard host and its controller are the canvas's own, so what shows is what the
 * canvas draws; the controller also measures what an agent outlines.
 */
function Plate({
  label,
  artboards,
  loaded,
  css,
  assetUrl,
  build,
  frameLoaders,
  marks,
  banner,
  onOpen,
}: {
  label: string;
  artboards: readonly CanvasArtboard[];
  loaded: boolean;
  css: string;
  assetUrl: (name: string) => string | undefined;
  build: DesignBuild;
  frameLoaders: ReadonlyMap<string, FrameLoaderPhase>;
  marks: readonly AgentMark[];
  banner: ReactNode;
  onOpen?: () => void;
}) {
  const plate = useRef<HTMLDivElement>(null);
  const controller = useMemo(() => new CanvasController(), []);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [, setDrawn] = useState(0);

  useLayoutEffect(() => {
    const element = plate.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Drawn again (a newer version, fonts, images): sizes and outlines measure anew.
  useEffect(() => controller.onRendered(() => setDrawn((count) => count + 1)), [controller]);

  const byId = new Map(artboards.map((artboard) => [artboard.id, artboard]));
  const layout = coverLayout(
    artboards.map((artboard) => ({ id: artboard.id, ...coverSize(artboard.tree, controller.size(artboard.id)) })),
    size,
    { banner: Boolean(banner) },
  );
  const scale = layout.scale || 1;
  // What measuring divides by: the plate's scale is the canvas's zoom here.
  controller.view = { x: 0, y: 0, zoom: scale };
  const shown = new Set(layout.covers.map((cover) => cover.id));
  // Outlines measure what is drawn: once a new layout is on the page, measure again.
  const layoutKey = `${scale}|${layout.covers.map((cover) => `${cover.id}:${cover.x}:${cover.y}`).join(",")}`;
  useLayoutEffect(() => setDrawn((count) => count + 1), [layoutKey]);

  // A drawn layer's box in the plate's pixels, for an agent's outline.
  const boxOf = (artboard: string, oid: string): Rect | null => {
    const element = controller.element(artboard, oid);
    const host = plate.current;
    if (!element || !host) return null;
    const origin = host.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return { x: box.left - origin.left - host.clientLeft, y: box.top - origin.top - host.clientTop, width: box.width, height: box.height };
  };

  return (
    <div
      ref={plate}
      role="img"
      aria-label={`${label}: ${artboards.length === 1 ? "1 artboard" : `${artboards.length} artboards`}`}
      onDoubleClick={onOpen}
      className="relative aspect-[2/1] max-h-[440px] min-h-56 w-full overflow-hidden rounded-xl border border-border bg-muted select-none dark:bg-sidebar"
    >
      <div aria-hidden className="pointer-events-none absolute inset-0">
        {layout.covers.map((cover) => (
          <div
            key={cover.id}
            className="absolute shadow-[0_1px_2px_rgb(14_15_18/0.08),0_6px_16px_rgb(14_15_18/0.08)]"
            style={{ left: cover.x, top: cover.y, width: cover.width, height: cover.height }}
          />
        ))}
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `scale(${scale})` }}>
          {layout.covers.map((cover) => (
            <ArtboardHost
              key={cover.id}
              id={cover.id}
              html={withAssetUrls(byId.get(cover.id)!.html, assetUrl)}
              css={css}
              x={cover.x / scale}
              y={cover.y / scale}
              editing={null}
              controller={controller}
              onCommitText={noop}
              build={build.phasesOf(cover.id)}
              onDrawn={build.drawn}
            />
          ))}
        </div>
      </div>

      {/* Names over the covers and the agents' outlines, in the plate's pixels as on the canvas. */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        {layout.covers.map((cover) => {
          const artboard = byId.get(cover.id)!;
          return (
            <ArtboardLabel
              key={cover.id}
              artboard={cover.id}
              name={artboard.tree.name ?? "Artboard"}
              selected={false}
              loader={frameLoaders.get(cover.id) ?? null}
              size={cover.width >= 140 ? coverSize(artboard.tree, controller.size(cover.id)) : null}
              // Too narrow for the name, the canvas's frame-size sea and its word: the row-size sea.
              compact={cover.width < 200}
              className={cover.width < 28 ? "invisible" : undefined}
              style={{ left: cover.x, top: cover.y - 4, maxWidth: cover.width, transform: "translateY(-100%)" }}
            />
          );
        })}
        {marks
          .filter((mark) => mark.artboard && shown.has(mark.artboard))
          .map((mark, index) => (
            <AgentOutline key={`${mark.artboard}-${index}`} mark={mark} boxOf={boxOf} rootOf={(artboard) => byId.get(artboard)?.tree.root.oid ?? null} />
          ))}
      </div>

      {artboards.length === 0 ? (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">
          {loaded ? "No artboards yet" : <Spinner variant="current" className="text-muted-foreground" />}
        </div>
      ) : null}
      {layout.more > 0 ? <span className="absolute right-3 bottom-2.5 text-2xs font-medium text-muted-foreground">+{layout.more} more</span> : null}
      {banner ? <div className="pointer-events-none absolute inset-x-3 top-3 z-10">{banner}</div> : null}
    </div>
  );
}
