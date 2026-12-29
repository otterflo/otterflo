import { designDisplayName, type DesignOp } from "@otterflo/design";
import { toast } from "@otterflo/ui/components/sonner";
import { detectPlatform } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { TreeNode } from "@/lib/tree/tree-state";
import { usePointedAt } from "@/features/chats/beside/about";
import { bringChat } from "@/features/chats/beside/moves";
import { displayName } from "@/features/files/display-name";
import { Breadcrumb, FileBarControls, SaveStatus } from "@/features/files/editor/file-bar";
import { EditButton } from "@/features/files/editor/view-switch";
import { aboutPicked, askLabel } from "./about-design";
import { CommentsButton } from "./comments/comments-button";
import { OpenDesignMenu, type WayBack } from "./open-menu";
import { AgentBanner } from "./activity/agent-banner";
import { useDesignActivity } from "./activity/use-activity";
import { useDesignPresence } from "@/features/live/design-presence";
import { DocPresence } from "@/features/live/doc-presence";
import { useLiveSession } from "@/features/live/hooks";
import { useDesignBuild } from "./activity/use-build";
import { useFrameLoaders } from "./activity/use-frame-loaders";
import type { TextEditing } from "./canvas/artboard-host";
import { withAssetUrls } from "./canvas/artboard-html";
import { AskAtPicked, type AskAtPickedHandle } from "./canvas/ask-at-picked";
import { hasAskDraft } from "./canvas/ask-draft";
import { askPlace, type AskPlace } from "./canvas/ask-place";
import { editByHand, useByHand } from "./canvas/by-hand";
import { Canvas, type ArtboardBadge, type CanvasArtboardView } from "./canvas/canvas";
import { CanvasController } from "./canvas/canvas-controller";
import { CanvasItems } from "./canvas/canvas-items";
import { arrowDelta, moveOps, nudgeFlowOps, type DragSubject } from "./canvas/drag-ops";
import type { CanvasAction, MenuTarget } from "./canvas/canvas-menu";
import { CanvasStrip, STRIP_ROOM } from "./canvas/frame-strip";
import { frameLookedAt, viewAt, viewOnOpen, type PlacedFrame } from "./canvas/frames-in-view";
import { fitView, nextArtboardPlace, nextZoomStep, placeForCopy, previousZoomStep, revealRect, viewIn, zoomAt, type Point, type Rect, type Viewport } from "./canvas/geometry";
import { normalizeSelection } from "./canvas/hit-test";
import { fittedImage, imageHtml, insertOps } from "./canvas/insert";
import { designKeyAction, isTypingTarget, type DesignKeyAction } from "./canvas/keys";
import { SelectionToolbar } from "./canvas/selection-toolbar";
import { DesignToolbar } from "./canvas/toolbar";
import { useFlight } from "./canvas/use-flight";
import type { ZoomTo } from "./canvas/zoom-items";
import { copyHtml, htmlForCopy, layersForCopy } from "./export/copy-html";
import { ShareButton, type Sharing } from "./export/export-popover";
import { designExtensions, type DesignApi, type DesignSelection, type DesignTool } from "./extensions";
import { EmptyDesign } from "./empty-design";
import { HtmlView } from "./html-view";
import { Inspector } from "./inspector/inspector";
import { autoLayoutStyles, CANVAS_SECTIONS } from "./inspector/sections";
import { useNewArtboards } from "./designs/seen";
import { DesignTime } from "./history/design-time";
import { useHistoryPane } from "./history/use-history-pane";
import { elementChildren, findNode, isAbsolute, parentMap } from "./layers/layer-tree";
import { LayersPanel } from "./layers/layers-panel";
import { PresentHost } from "./present/presenter";
import { startPresenting } from "./present/store";
import { engineFor, useDesign } from "./use-design";

// The plug-ins (brand-kit/, export/, live-data/, comments/, …) register themselves.
import.meta.glob("./*/register.ts", { eager: true });

/*
 * A design open on its canvas (contracts/design.md, "Where a design opens"), the same in Designs, on Home
 * and beside a chat: where it is and when it changed, the canvas, and at its bottom the plug-ins' bars over
 * the strip of every artboard, with Share. A layer is picked, moved, resized and typed in right there; the
 * tools, the Artboards and Layers panel and the inspector come with "Edit by hand" (E, canvas/by-hand.ts).
 * What an agent changes just lands; the time opens what changed, with Undo for each change (history/).
 * While an agent designs, a banner over the canvas says so, with Stop, the dots move beside the name of the
 * artboard it writes, and the layers it writes build in as a dot screen.
 */

const EMPTY: DesignSelection = { artboard: null, oids: [] };
/** From this width the layers, the inspector and the comments stand beside the canvas; under it they lie over it, one at a time. */
const NARROW = 820;

/** Beside a panel that lies over it, this much of the canvas is still worth showing things in. */
const ROOM_BESIDE = 340;
/**
 * How wide each of them is (its own `w-…`), and where what floats on the canvas ends beside it: from
 * its width and ROOM_BESIDE on, 12px from its edge.
 */
const LAYERS = { left: 216, right: 0, beside: "@min-[556px]/canvas:left-57" };
const INSPECTOR = { left: 0, right: 248, beside: "@min-[588px]/canvas:right-65" };
const PANEL = { left: 0, right: 272, beside: "@min-[612px]/canvas:right-71" };
/** The line at the canvas's top while an agent works. */
const BANNER_ROOM = 38;
const NOTHING_OVER = { left: 0, right: 0, beside: "" };

/**
 * Where each open design was left, for this page's life: the view and the selection come back
 * when it is opened again, after a trip to Files or a chat.
 */
const remembered = new Map<string, { view: Viewport; selection: DesignSelection }>();

export function DesignView({
  node,
  back,
  onAncestor,
  onOpenInDesign,
  show = null,
  onShown,
}: {
  node: TreeNode;
  /** The page it was opened from, in ··· (designs/design-page.tsx). */
  back?: WayBack;
  /** A folder in the design's place was clicked: show it in Files. */
  onAncestor?: (folder: TreeNode) => void;
  /** In Files: the same design in Designs, in ···. */
  onOpenInDesign?: () => void;
  /** The artboard a link asked for: its id, or its file's node id. It is said back once it shows. */
  show?: string | null;
  onShown?: () => void;
}) {
  const { session, state, design, css, fontsLoaded, readOnly, files } = useDesign(node);
  const controller = useMemo(() => new CanvasController(), []);
  const extensions = useMemo(() => designExtensions(), []);
  const sections = useMemo(() => [...CANVAS_SECTIONS, ...extensions.inspectorSections].sort((a, b) => a.order - b.order), [extensions]);
  const mac = useMemo(() => detectPlatform() === "mac", []);

  const memory = remembered.get(node.id);
  const [selection, setSelection] = useState<DesignSelection>(memory?.selection ?? EMPTY);
  const [tool, setTool] = useState<DesignTool>("move");
  const [view, setView] = useState<Viewport>(memory?.view ?? { x: 48, y: 48, zoom: 0.2 });
  const [rightPanel, setRightPanel] = useState("inspector");
  const [htmlOpen, setHtmlOpen] = useState(false);
  /** Whose HTML shows while nothing is picked: the artboard somebody looked at. */
  const [htmlOf, setHtmlOf] = useState<string | null>(null);
  const byHand = useByHand();
  const [editing, setEditing] = useState<TextEditing | null>(null);
  const [panning, setPanning] = useState(false);
  const [width, setWidth] = useState<"wide" | "narrow" | "tight" | null>(null);
  const narrow = width === null ? null : width !== "wide";
  const [openPanel, setOpenPanel] = useState<"layers" | "inspector" | null>(null);
  const [sharing, setSharing] = useState<Sharing | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  /** The box at what is picked, and where it stood last. */
  const askBox = useRef<AskAtPickedHandle>(null);
  const askStands = useRef<AskPlace | null>(null);
  const fitted = useRef(Boolean(memory));
  useEffect(() => {
    remembered.set(node.id, { view, selection });
  }, [node.id, view, selection]);

  const activity = useDesignActivity(node.id);
  // The live view: people's pointers and selections here, and agents at work here as present.
  const designPresence = useDesignPresence(node.id, selection);
  const live = useLiveSession();
  useEffect(() => {
    if (!live) return;
    const source = `design:${node.id}`;
    live.agents.setDesign(source, node.id, activity.runs);
    return () => live.agents.setDesign(source, node.id, []);
  }, [live, node.id, activity.runs]);
  // What somebody else made since the person last looked.
  const fresh = useNewArtboards(node.id, files.artboards);

  // Layers that went away (an agent's change, someone else's save) leave the selection. One whose artboard
  // is still being read stays: what was picked when the design was left is picked again.
  useEffect(() => {
    if (!selection.artboard || !state.loaded) return;
    const artboard = state.artboards.find((each) => each.id === selection.artboard);
    if (!artboard) {
      if (!files.artboards.some((each) => each.id === selection.artboard)) setSelection(EMPTY);
      return;
    }
    const parents = parentMap(artboard.tree);
    const kept = normalizeSelection(selection.oids, (oid) => parents.get(oid) ?? null, (oid) => parents.has(oid));
    if (kept.length === selection.oids.length) return;
    if (kept.length === 0 && (hasAskDraft(node.id) || askBox.current?.hasKeyboard())) {
      // Somebody is asking about it: the question stays, about the artboard it was on.
      setSelection({ artboard: artboard.id, oids: [artboard.tree.root.oid] });
      toast("The layer you picked is gone", { description: `Your question is about “${artboard.tree.name ?? "Artboard"}” now.` });
    } else setSelection({ artboard: kept.length ? artboard.id : null, oids: kept });
  }, [state.artboards, state.loaded, files.artboards]);

  // Its history: the list in the chat's place, and the change picked there in the canvas's.
  const known = useMemo(() => {
    const nodeOf = new Map(files.artboards.map((artboard) => [artboard.id, artboard.node.id]));
    return new Map(state.artboards.flatMap(({ id, tree }) => (nodeOf.has(id) ? [[nodeOf.get(id)!, { id, name: tree.name }] as const] : [])));
  }, [files.artboards, state.artboards]);
  const dress = useMemo(() => ({ css, assetUrl: design.assetUrl }), [css, design.assetUrl]);
  const itself = { id: node.id, name: designDisplayName(node.name), rootId: node.rootId };
  const history = useHistoryPane({
    design: itself,
    known,
    dress,
    canEdit: !readOnly,
  });


  // The canvas's keys, such as V, T and C, answer from the start, unless the person is somewhere else.
  useEffect(() => {
    if (document.activeElement === null || document.activeElement === document.body) rootRef.current?.focus({ preventScroll: true });
  }, []);

  // A panel that closes from inside had the keyboard: it goes on in the design.
  const hadPanel = useRef(rightPanel);
  useLayoutEffect(() => {
    if (hadPanel.current !== rightPanel && document.activeElement === document.body) rootRef.current?.focus({ preventScroll: true });
    hadPanel.current = rightPanel;
  }, [rightPanel]);

  // Measure before the initial zoom. Beside a chat the canvas gets the full pane and
  // Layers and Inspector open one at a time without changing the canvas transform.
  useLayoutEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth >= NARROW ? "wide" : element.clientWidth >= PANEL.right + ROOM_BESIDE ? "narrow" : "tight");
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const apply = useCallback(
    (artboard: string, ops: DesignOp[]) => {
      if (readOnly || ops.length === 0) return null;
      const outcome = session.apply(artboard, ops);
      if (outcome && outcome.removed.length > 0) toast(`Some of that isn't allowed in a design, so it was left out`);
      return outcome;
    },
    [session, readOnly],
  );

  const rects = useCallback(
    (ids?: readonly string[]) =>
      (ids ?? state.artboards.map((artboard) => artboard.id)).map((id) => controller.rect(id)).filter((rect): rect is Rect => rect !== null),
    [controller, state.artboards],
  );

  const panel = rightPanel === "inspector" ? null : (extensions.rightPanels.find((each) => each.id === rightPanel) ?? null);
  const compactPanel = panel || !byHand ? null : openPanel;
  // In a narrow place a panel lies over one side of the canvas.
  const over = !narrow ? NOTHING_OVER : panel ? PANEL : compactPanel === "inspector" ? INSPECTOR : compactPanel === "layers" ? LAYERS : NOTHING_OVER;

  // One picked thing has a box of its own to ask in. Then the chat beside it is about the whole design.
  // For several, for somebody who only reads, and where a panel leaves no room for that box, the chat's is about them.
  const picked = aboutPicked(itself, selection, state.artboards, !readOnly);
  const clear = over === NOTHING_OVER || (rootRef.current?.clientWidth ?? 0) - over.left - over.right >= ROOM_BESIDE;
  const asksAtPicked = picked !== null && !readOnly && selection.oids.length === 1 && !htmlOpen && !history.page && clear;
  usePointedAt(picked && !asksAtPicked ? { ...picked, onClear: () => setSelection(EMPTY) } : null);
  /** How high the bars at the canvas's bottom are, with the strip. */
  const [bars, setBars] = useState(0);
  const watchBars = useCallback((element: HTMLDivElement | null) => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setBars(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // What is shown goes where nothing lies over it: above the strip, and beside such a panel.
  const covered = state.artboards.length === 0 ? 0 : state.artboards.length === 1 ? STRIP_ROOM.share : STRIP_ROOM.frames;
  const room = useCallback(() => {
    const { width, height } = controller.viewportSize();
    const beside = width - over.left - over.right >= ROOM_BESIDE ? over : NOTHING_OVER;
    return { left: beside.left, width: width - beside.left - beside.right, height: Math.max(0, height - covered) };
  }, [controller, covered, over]);

  const reveal = useCallback(
    (artboard: string, oid?: string | null) => {
      const rect = oid ? controller.canvasBox(artboard, oid) : controller.rect(artboard);
      if (!rect) return;
      setView((current) => viewIn(room(), current, (view, space) => revealRect(view, rect, space)));
    },
    [controller, room],
  );

  const select = useCallback((next: DesignSelection) => {
    setSelection(next);
  }, []);

  const api = useMemo<DesignApi>(
    () => ({
      design,
      selection,
      select,
      tool,
      setTool,
      apply: (artboard, ops) => void apply(artboard, ops),
      updateManifest: (change) => {
        if (!readOnly) session.updateManifest(change);
      },
      zoom: view.zoom,
      toViewport: (artboard, x, y) => controller.toViewport(artboard, x, y),
      measure: (artboard, oid) => controller.measure(artboard, oid),
      rightPanel,
      setRightPanel,
      panelFits: width !== "tight",
      readOnly,
      reveal,
      agentTargets: activity.targets.map((target) => ({ artboard: target.artboard, oids: target.oids, agent: target.run.agent })),
    }),
    // `fontsLoaded` and `view` change what is measured.
    [design, selection, select, tool, apply, readOnly, session, view, controller, rightPanel, width, reveal, activity.targets, fontsLoaded],
  );

  // Plug-ins' render transforms run as hooks, in the order they registered.
  const transforms = extensions.renderTransforms.map((transform) => transform.useTransform(api));
  const artboardViews = useMemo<CanvasArtboardView[]>(
    () =>
      state.artboards.map((artboard) => {
        let html = artboard.html;
        for (const transform of transforms) if (transform) html = transform(artboard.id, html);
        return { id: artboard.id, tree: artboard.tree, shown: withAssetUrls(html, design.assetUrl) };
      }),
    [state.artboards, design.assetUrl, ...transforms],
  );

  /** The artboards the canvas has drawn, with their places. */
  const placed = (): PlacedFrame[] =>
    state.artboards.flatMap(({ id }) => {
      const rect = controller.rect(id);
      return rect ? [{ id, rect }] : [];
    });

  // What it opens on, once its artboards have drawn: after a render of this view, or when the canvas
  // draws them in a render of its own (it reports each drawing), whichever comes last. Not before there
  // are artboards: the design reads as loaded with none while Files' tree hasn't given it design.json
  // yet, and showing nothing then left it at 20% in the corner. The same for the artboard of a link.
  const asked = show ? (files.artboards.find((each) => each.id === show || each.node.id === show)?.id ?? null) : null;
  const shownFor = useRef<string | null>(null);
  const settle = useRef(() => {});
  settle.current = () => {
    const isAsked = show !== null && shownFor.current !== show;
    if (narrow === null || (fitted.current && !isAsked) || !state.loaded || state.artboards.length === 0) return;
    const space = room();
    if (space.width === 0) return;
    const frames = placed();
    if (frames.length < state.artboards.length) return;
    if (!fitted.current) setView((current) => viewIn(space, current, () => viewOnOpen(frames, space, asked ?? newestArtboard(files.artboards))));
    else if (asked) setView((current) => viewIn(space, current, (view) => viewAt(frames, space, asked, view)));
    fitted.current = true;
    shownFor.current = show;
    if (show !== null) onShown?.();
  };
  useLayoutEffect(() => settle.current());
  useEffect(() => controller.onRendered(() => settle.current()), [controller]);

  const fly = useFlight(view, setView, room);
  /** What the strip does with an artboard. None of it changes what is picked, but Duplicate picks the copy, as ⌘D does. */
  const strip = useRef({ go: (_id: string) => {}, act: (_action: CanvasAction, _id: string) => {}, ask: () => {} });
  strip.current = {
    go: (id) => {
      const artboard = state.artboards.find((each) => each.id === id);
      if (!artboard) return;
      if (htmlOpen) setSelection({ artboard: id, oids: [artboard.tree.root.oid] });
      else fly(viewIn(room(), view, (current, space) => viewAt(placed(), space, id, current)));
    },
    act: (action, id) => {
      if (action === "ask") {
        const root = state.artboards.find((each) => each.id === id)?.tree.root.oid;
        if (!root) return;
        setHtmlOpen(false);
        setSelection({ artboard: id, oids: [root] });
        requestAnimationFrame(() => {
          strip.current.go(id);
          strip.current.ask();
        });
      } else if (action === "export") setSharing({ only: id });
      else if (action === "delete") void deleteArtboard(id);
      else if (action === "duplicate") void duplicateArtboard(id);
      else if (action === "rename") {
        setHtmlOpen(false);
        setRenaming(id);
        // Its name is over the artboard on the canvas: the field opens there.
        requestAnimationFrame(() => strip.current.go(id));
      }
    },
    ask: () => (asksAtPicked ? askBox.current?.focus() : bringChat()),
  };
  /** `/` and the menu: into the box at what is picked, or else the chat's. */
  function askAboutPicked() {
    const [oid] = selection.oids;
    if (asksAtPicked && askStands.current?.inView === false) reveal(selection.artboard!, oid);
    if (tool !== "move") setTool("move");
    strip.current.ask();
  }
  const goTo = useCallback((id: string) => strip.current.go(id), []);
  const onFrameAction = useCallback((action: CanvasAction, id: string) => strip.current.act(action, id), []);

  const toDesign = useCallback(() => rootRef.current?.focus({ preventScroll: true }), []);
  const canvasElement = useCallback(() => controller.viewport, [controller]);

  const viewportCenter = () => {
    const space = room();
    return { x: space.left + space.width / 2, y: space.height / 2 };
  };

  function showHtml(open: boolean) {
    if (open) setHtmlOf(frameLookedAt(placed(), view, room()));
    setHtmlOpen(open);
  }

  function toggleByHand() {
    if (byHand) {
      if (tool !== "comment") setTool("move");
      setOpenPanel(null);
    } else if (selection.artboard) {
      // The layers come over the canvas's left side: what is picked stays in sight.
      const [oid] = selection.oids;
      requestAnimationFrame(() => reveal(selection.artboard!, oid));
    }
    editByHand(!byHand);
  }

  // The tools and the layers push the canvas's corner: what it shows stays where it is on the page.
  const corner = useRef<Point | null>(null);
  useLayoutEffect(() => {
    const page = rootRef.current?.getBoundingClientRect();
    const canvas = controller.viewport?.getBoundingClientRect();
    const before = corner.current;
    const now = page && canvas && canvas.width > 0 ? { x: canvas.left - page.left, y: canvas.top - page.top } : null;
    corner.current = now;
    if (before && now && (before.x !== now.x || before.y !== now.y)) {
      setView((current) => ({ ...current, x: current.x + before.x - now.x, y: current.y + before.y - now.y }));
    }
  });

  function zoom(action: ZoomTo) {
    const show = (rects: readonly Rect[], maxZoom: number) => setView((current) => viewIn(room(), current, (_view, space) => fitView(rects, space, { maxZoom })));
    if (action === "in") setView((current) => zoomAt(current, nextZoomStep(current.zoom), viewportCenter()));
    else if (action === "out") setView((current) => zoomAt(current, previousZoomStep(current.zoom), viewportCenter()));
    else if (action === "fit") {
      const all = rects();
      if (all.length > 0) show(all, 1);
    } else if (action === "selection") {
      const boxes = selection.artboard ? selection.oids.map((oid) => controller.canvasBox(selection.artboard!, oid)).filter((box): box is Rect => box !== null) : [];
      const target = boxes.length > 0 ? boxes : rects();
      if (target.length > 0) show(target, 4);
    } else setView((current) => zoomAt(current, action, viewportCenter()));
  }

  async function addArtboard(rect?: Rect) {
    if (readOnly) return;
    const place = rect ?? { ...nextArtboardPlace(state.artboards.map((each) => controller.rectOf(each))), width: 1080, height: 1080 };
    const id = await session.createArtboard({
      name: rect ? "Frame" : `Artboard ${state.artboards.length + 1}`,
      width: Math.max(1, Math.round(place.width)),
      height: Math.max(1, Math.round(place.height)),
      x: place.x,
      y: place.y,
    });
    if (!id) return;
    setSelection({ artboard: id, oids: [id] });
    requestAnimationFrame(() => reveal(id));
    // The button of an empty design is gone with the first one: its keys go on from the canvas.
    if (document.activeElement === document.body) rootRef.current?.focus({ preventScroll: true });
  }

  async function duplicateArtboard(id: string) {
    const artboard = state.artboards.find((each) => each.id === id);
    if (!artboard || readOnly) return;
    const others = state.artboards.filter((each) => each !== artboard).map((each) => controller.rectOf(each));
    const copy = await session.duplicateArtboard(id, placeForCopy(controller.rectOf(artboard), others));
    if (!copy) return;
    setSelection({ artboard: copy, oids: [copy] });
    requestAnimationFrame(() => reveal(copy));
  }

  async function deleteArtboard(id: string) {
    if (readOnly) return;
    const name = state.artboards.find((each) => each.id === id)?.tree.name ?? "Artboard";
    const bringBack = await session.deleteArtboard(id);
    if (!bringBack) return;
    // Deleted from the strip, it needn't be what is picked.
    setSelection((current) => (current.artboard === id ? EMPTY : current));
    toast(`Deleted “${name}”`, { action: { label: "Undo", onClick: () => void bringBack() } });
  }

  function subject(artboard: string, oid: string): DragSubject | null {
    const tree = state.artboards.find((each) => each.id === artboard)?.tree;
    const layer = tree ? findNode(tree, oid) : null;
    if (!tree || !layer) return null;
    if (layer.oid === tree.root.oid) return { oid, artboard: true, absolute: false, box: { x: tree.x, y: tree.y, width: 0, height: 0 }, styles: layer.styles };
    const box = controller.measure(artboard, oid);
    if (!box) return null;
    return { oid, artboard: false, absolute: isAbsolute(layer), box, styles: layer.styles };
  }

  function createdRoots(artboard: string, created: readonly string[]): string[] {
    const html = session.edits(artboard)?.html;
    if (!html) return [];
    const parents = parentMap(engineFor(artboard).parseArtboard(html));
    const set = new Set(created);
    return created.filter((oid) => {
      const parent = parents.get(oid);
      return parent !== undefined && !(parent && set.has(parent));
    });
  }

  function run(action: DesignKeyAction): boolean {
    const artboard = state.artboards.find((each) => each.id === selection.artboard);
    const oids = selection.oids;
    const rootSelected = artboard && oids.includes(artboard.tree.root.oid);
    switch (action.type) {
      case "tool":
        if (readOnly && action.tool !== "comment" && action.tool !== "move") return false;
        if (action.tool === "image") imageInput.current?.click();
        else setTool(action.tool);
        // Somebody who draws wants the tools.
        if (action.tool === "frame" || action.tool === "text" || action.tool === "rectangle") editByHand(true);
        return true;
      case "by-hand":
        toggleByHand();
        return true;
      case "ask":
        askAboutPicked();
        return true;
      case "zoom-in":
        zoom("in");
        return true;
      case "zoom-out":
        zoom("out");
        return true;
      case "zoom-fit":
        zoom("fit");
        return true;
      case "zoom-100":
        zoom(1);
        return true;
      case "zoom-selection":
        zoom("selection");
        return true;
      case "undo": {
        const id = session.undo(selection.artboard);
        if (!id) toast("Nothing to undo");
        return true;
      }
      case "redo":
        session.redo(selection.artboard);
        return true;
      case "html":
        showHtml(!htmlOpen);
        return true;
      case "escape":
        if (controller.letGo()) return true;
        if (tool !== "move") setTool("move");
        else if (oids.length > 0 && artboard) {
          const parents = parentMap(artboard.tree);
          const parent = parents.get(oids[0]!) ?? null;
          setSelection(parent && !rootSelected ? { artboard: artboard.id, oids: [parent] } : EMPTY);
        } else if (activity.stop) activity.stop();
        return true;
      default:
        break;
    }
    if (!artboard || oids.length === 0 || readOnly) return false;
    switch (action.type) {
      case "nudge": {
        const delta = arrowDelta(action.key, action.big);
        const ops: DesignOp[] = [];
        const parents = parentMap(artboard.tree);
        for (const oid of oids) {
          const each = subject(artboard.id, oid);
          if (!each) continue;
          if (each.artboard || each.absolute) ops.push(...moveOps(each, delta));
          else {
            const parent = parents.get(oid);
            const parentNode = parent ? findNode(artboard.tree, parent) : null;
            if (parent && parentNode) ops.push(...nudgeFlowOps(elementChildren(parentNode).map((child) => child.oid), oid, parent, action.key));
          }
        }
        apply(artboard.id, ops);
        return true;
      }
      case "delete":
        if (rootSelected) void deleteArtboard(artboard.id);
        else {
          apply(artboard.id, [{ op: "delete", oids }]);
          setSelection(EMPTY);
        }
        return true;
      case "duplicate":
        if (rootSelected) void duplicateArtboard(artboard.id);
        else {
          const outcome = apply(artboard.id, [{ op: "duplicate", oids }]);
          const copies = outcome ? createdRoots(artboard.id, outcome.created) : [];
          if (copies.length > 0) setSelection({ artboard: artboard.id, oids: copies });
        }
        return true;
      case "enter": {
        const layer = findNode(artboard.tree, oids[0]!);
        if (!layer) return false;
        if (layer.kind === "text") setEditing({ artboard: artboard.id, oid: layer.oid });
        else {
          const children = elementChildren(layer).map((child) => child.oid);
          if (children.length > 0) setSelection({ artboard: artboard.id, oids: children });
        }
        return true;
      }
      case "select-all": {
        const parents = parentMap(artboard.tree);
        const parent = rootSelected ? artboard.tree.root.oid : (parents.get(oids[0]!) ?? artboard.tree.root.oid);
        const parentNode = findNode(artboard.tree, parent);
        if (parentNode) setSelection({ artboard: artboard.id, oids: elementChildren(parentNode).map((child) => child.oid) });
        return true;
      }
      case "auto-layout": {
        const layer = findNode(artboard.tree, oids[0]!);
        if (layer && (layer.kind === "frame" || layer.kind === "artboard")) apply(artboard.id, oids.map((oid) => ({ op: "styles" as const, oid, styles: autoLayoutStyles(layer) })));
        return true;
      }
      default:
        return false;
    }
  }

  /** What the canvas's own menu does. What it is about is picked by then, so its keys do the same. */
  function onCanvasAction(action: CanvasAction, target: MenuTarget) {
    switch (action) {
      case "ask":
        return askAboutPicked();
      case "by-hand":
        return toggleByHand();
      case "zoom-fit":
        return zoom("fit");
      case "new-artboard":
        return void addArtboard();
      case "duplicate":
      case "delete":
        return void run({ type: action });
      case "copy-html":
        return void copyPicked();
      case "comment":
        if (target.on !== "ground") extensions.canvasClicks.find((click) => click.tool === "comment")?.onClick(api, target.place);
        return;
      default:
        if (target.on !== "ground") onFrameAction(action, target.artboard);
    }
  }

  async function copyPicked() {
    const { artboard: id, oids } = selection;
    const artboard = state.artboards.find((each) => each.id === id);
    if (!artboard || oids.length === 0) return;
    const whole = oids.includes(artboard.tree.root.oid);
    try {
      await copyHtml(whole ? htmlForCopy([artboard], css) : layersForCopy(artboard.tree, oids, css));
      toast.success(whole ? "Copied the artboard as HTML" : oids.length === 1 ? "Copied the layer as HTML" : `Copied ${oids.length} layers as HTML`);
    } catch {
      toast.error("Couldn't copy the HTML");
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const origin = event.nativeEvent.composedPath()[0] ?? event.target;
    if (event.defaultPrevented || editing) return;
    // The canvas isn't there while one of the design's changes is: nothing for its keys to work on.
    if (history.page) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      history.close();
      return;
    }
    // ⇧⌘M works from inside the HTML view's text too, to go back to the canvas.
    if (isTypingTarget(origin)) {
      if (designKeyAction(event, mac)?.type === "html") {
        event.preventDefault();
        showHtml(!htmlOpen);
      }
      return;
    }
    // A focused button owns activation and a toolbar owns arrow navigation. Don't pan,
    // start editing or nudge the selection when someone is using those controls.
    if (
      origin instanceof Element &&
      origin.closest("button, [role='toolbar']") &&
      (event.key === " " || event.key === "Enter" || event.key.startsWith("Arrow"))
    ) return;
    // The buttons beside its words: no key there works on the canvas.
    if (origin instanceof Element && origin.closest("[data-slot=ask-here]")) return;
    // From the canvas Tab goes to what floats at the picked thing.
    if (event.key === "Tab" && !event.shiftKey && origin === rootRef.current && asksAtPicked && askStands.current?.inView && tool === "move") {
      event.preventDefault();
      askBox.current?.focus();
      return;
    }
    if (event.key === " " && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      if (!event.repeat) setPanning(true);
      return;
    }
    const action = designKeyAction(event, mac);
    if (!action) return;
    if (run(action)) event.preventDefault();
  }

  async function onImage(file: File | undefined) {
    if (!file || readOnly) return;
    const target =
      state.artboards.find((each) => each.id === selection.artboard) ?? state.artboards[0] ?? null;
    if (!target) {
      toast("Add an artboard first");
      return;
    }
    const src = (await session.uploadAsset(file))?.src;
    if (!src) return;
    const natural = await imageSize(file);
    const width = controller.size(target.id)?.width ?? target.tree.width ?? 1080;
    const height = controller.size(target.id)?.height ?? target.tree.height ?? 1080;
    const size = fittedImage(natural, width);
    // Into the selected frame, else the artboard, in the middle.
    const picked = selection.artboard === target.id && selection.oids[0] ? findNode(target.tree, selection.oids[0]) : null;
    const parent = picked && (picked.kind === "frame" || picked.kind === "artboard") ? picked : target.tree.root;
    const parentBox = controller.measure(target.id, parent.oid) ?? { x: 0, y: 0, width, height };
    const at = { x: (parentBox.width - size.width) / 2, y: (parentBox.height - size.height) / 2 };
    const name = file.name.replace(/\.[^.]+$/, "") || "Image";
    const outcome = apply(target.id, insertOps(parent.oid, imageHtml(src, at, size, name), { root: parent.oid === target.tree.root.oid, parentPositioned: !controller.isStatic(target.id, parent.oid) }));
    const created = outcome?.created[0];
    if (created) setSelection({ artboard: target.id, oids: [created] });
  }

  // Agents at work: the layers they set, and the artboards they design or made.
  // The artboard each agent works on now, or worked on last while its run is still at it.
  const designing = useMemo(
    () => new Set(activity.runs.flatMap((each) => ((each.current ?? each.last)?.artboard ? [(each.current ?? each.last)!.artboard!] : []))),
    [activity.runs],
  );
  const frameLoaders = useFrameLoaders(designing);
  // Only what an agent writes while the person watches builds: it starts once the design has drawn.
  const build = useDesignBuild(node.id, state.loaded);
  const badges = useMemo(() => {
    const map = new Map<string, ArtboardBadge>();
    for (const id of fresh) map.set(id, { kind: "new" });
    for (const id of designing) map.set(id, { kind: "designing" });
    return map;
  }, [fresh, designing]);
  const agentOnSelection = useMemo(() => {
    for (const target of activity.targets) {
      if (target.artboard === selection.artboard && target.oids.some((oid) => selection.oids.includes(oid))) return target.run.agent;
    }
    return null;
  }, [activity.targets, selection]);

  function togglePanel(next: "layers" | "inspector") {
    if (panel) setRightPanel("inspector");
    setOpenPanel(compactPanel === next ? null : next);
  }
  const shownArtboard = state.artboards.find((each) => each.id === (selection.artboard ?? htmlOf)) ?? state.artboards[0] ?? null;

  return (
    <div
      ref={rootRef}
      data-canvas-keys=""
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onKeyUp={(event) => {
        if (event.key === " ") setPanning(false);
      }}
      onBlur={() => setPanning(false)}
      className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
    >
      <h1 className="sr-only">{displayName(node)}</h1>
      <Breadcrumb
        node={node}
        onAncestor={onAncestor}
        trailing={
          <FileBarControls
            // Who's here, and the follow chip (the live view).
            presence={<DocPresence nodeId={node.id} />}
            saved={!readOnly ? <SaveStatus status={state.saveState} onRetry={state.saveState === "unsaved" ? () => session.flush() : undefined} /> : null}
            // As for a file that shows its text.
            viewSwitch={htmlOpen ? <EditButton editing onChange={() => showHtml(false)} /> : null}
            action={<CommentsButton api={api} />}
            time={<DesignTime designId={node.id} history={history} onOpen={() => session.flush()} />}
            more={
              <OpenDesignMenu
                node={node}
                canEdit={!readOnly}
                back={back}
                onOpenInDesigns={onOpenInDesign}
                onHistory={() => {
                  session.flush();
                  if (!history.open) history.toggle();
                }}
              >
                <CanvasItems
                  canEdit={!readOnly}
                  isEmpty={state.artboards.length === 0}
                  byHand={byHand}
                  onByHand={toggleByHand}
                  html={htmlOpen}
                  onHtml={() => showHtml(!htmlOpen)}
                  onComment={() => setTool("comment")}
                  onPresent={() => startPresenting(node.id, selection.artboard)}
                  undo={state.canUndo ? () => session.undo(selection.artboard) : null}
                  redo={state.canRedo ? () => session.redo(selection.artboard) : null}
                  onNewArtboard={() => void addArtboard()}
                  zoom={view.zoom}
                  onZoom={zoom}
                />
              </OpenDesignMenu>
            }
          />
        }
      />
      {history.page ?? (
        <>
          {byHand ? (
            <DesignToolbar
              panels={narrow ? { open: compactPanel, toggle: togglePanel } : undefined}
              tool={tool}
              readOnly={readOnly}
              onTool={(next) => (next === "image" ? imageInput.current?.click() : setTool(next))}
              zoom={view.zoom}
              onZoom={zoom}
            />
          ) : null}
          <input
            ref={imageInput}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
            hidden
            onChange={(event) => {
              void onImage(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <div className="relative flex min-h-0 flex-1">
            {byHand && (!narrow || compactPanel === "layers") ? (
              <LayersPanel
                floating={!!narrow}
                artboards={state.artboards}
                sizeOf={(id) => controller.size(id)}
                selection={selection}
                select={select}
                reveal={reveal}
                apply={(artboard, ops) => void apply(artboard, ops)}
                addArtboard={() => void addArtboard()}
                reorderArtboards={(ids) => session.updateManifest((manifest) => ({ ...manifest, order: ids }))}
                readOnly={readOnly}
                agentMarks={api.agentTargets}
                designing={designing}
                fresh={fresh}
              />
            ) : null}
            <div className="@container/canvas relative flex min-w-0 flex-1 flex-col">
              {htmlOpen ? (
                // The strip stands under the text, not over its last lines.
                <div className="flex min-h-0 flex-1 flex-col bg-background" style={{ paddingBottom: covered }}>
                  <HtmlView
                    artboard={shownArtboard}
                    file={files.artboards.find((each) => each.id === shownArtboard?.id)?.node.name ?? null}
                    readOnly={readOnly}
                    onChange={(id, html) => session.replaceHtml(id, html)}
                  />
                </div>
              ) : !state.loaded && state.artboards.length === 0 ? (
                <div className="flex-1 bg-canvas" aria-busy="true" aria-label="Loading" />
              ) : (
                <Canvas
                  controller={controller}
                  api={api}
                  artboards={artboardViews}
                  css={css}
                  view={view}
                  setView={setView}
                  selection={selection}
                  select={select}
                  tool={tool}
                  setTool={setTool}
                  readOnly={readOnly}
                  apply={apply}
                  editing={editing}
                  setEditing={setEditing}
                  panning={panning}
                  canvasClicks={extensions.canvasClicks}
                  overlays={extensions.overlays}
                  agents={activity.targets.map((target) => ({ artboard: target.artboard, oids: target.oids, name: target.run.agent.name }))}
                  people={designPresence.people}
                  onPointer={designPresence.setPointer}
                  badges={badges}
                  frameLoaders={frameLoaders}
                  buildOf={build.phasesOf}
                  onArtboardDrawn={build.drawn}
                  createArtboard={(rect) => {
                    // A person drawing the first artboard of an empty design keeps the view they drew in.
                    fitted.current = true;
                    void addArtboard(rect);
                  }}
                  renaming={renaming}
                  setRenaming={setRenaming}
                  menu={{ ask: askLabel(itself, !readOnly), byHand, onAction: onCanvasAction }}
                  layoutKey={fontsLoaded}
                  onPointerDownCapture={() => rootRef.current?.focus({ preventScroll: true })}
                  atPicked={(at) => {
                    const { width, height } = controller.viewportSize();
                    askStands.current =
                      at && askPlace({ ...at, room: { left: over.left, right: width - over.right, top: activity.banner ? BANNER_ROOM : 0, bottom: height - (bars > 0 ? bars + 16 : 0) } });
                    return (
                      <AskAtPicked
                        ref={askBox}
                        designId={node.id}
                        about={asksAtPicked ? picked : null}
                        place={askStands.current}
                        hidden={tool !== "move" || editing !== null || renaming !== null || (at?.isMoving ?? false)}
                        upload={async (file) => (await session.uploadAsset(file))?.nodeId ?? null}
                        onLeave={toDesign}
                        canvas={canvasElement}
                      />
                    );
                  }}
                />
              )}
              {state.loaded && state.artboards.length === 0 && !htmlOpen ? <EmptyDesign design={itself} canEdit={!readOnly} onNewArtboard={() => void addArtboard()} /> : null}
              {activity.banner && !htmlOpen ? (
                <div className={cn("pointer-events-none absolute inset-x-3 top-1.5 z-10 flex justify-center", over.beside)}>
                  <AgentBanner text={activity.banner} onStop={activity.stop} stopping={activity.stopping} />
                </div>
              ) : null}
              <div className={cn("pointer-events-none absolute inset-x-3 bottom-4 z-10 flex flex-col items-center gap-2", over.beside)} ref={watchBars}>
                {byHand && !htmlOpen && !editing && !panel && (!narrow || !compactPanel) ? <SelectionToolbar api={api} controller={controller} /> : null}
                {extensions.bottomBars.map((bar) => (
                  <div key={bar.id} className="pointer-events-auto">
                    <bar.Component api={api} />
                  </div>
                ))}
                {state.artboards.length > 0 ? (
                  <CanvasStrip
                    controller={controller}
                    artboards={artboardViews}
                    view={view}
                    bottom={covered}
                    only={htmlOpen ? (shownArtboard?.id ?? null) : null}
                    css={css}
                    canEdit={!readOnly}
                    ask={askLabel(itself, !readOnly)}
                    share={<ShareButton api={api} sharing={sharing} onSharing={setSharing} />}
                    onGo={goTo}
                    onAction={onFrameAction}
                  />
                ) : null}
              </div>
            </div>
            {panel ? (
              <aside
                aria-label={panel.title}
                className={cn("flex w-68 max-w-full shrink-0 flex-col overflow-hidden border-l border-border bg-background", narrow && "absolute inset-y-0 right-0 z-20 shadow-popover")}
              >
                <panel.Component api={api} />
              </aside>
            ) : byHand && (!narrow || compactPanel === "inspector") ? (
              <Inspector api={api} sections={sections} agent={agentOnSelection} floating={!!narrow} />
            ) : null}
          </div>
        </>
      )}
      <PresentHost api={api} />
    </div>
  );
}

/** The artboard changed last. */
function newestArtboard(artboards: readonly { id: string; node: { updatedAt: string } }[]): string | null {
  return artboards.reduce<{ id: string; node: { updatedAt: string } } | null>((newest, each) => (newest && newest.node.updatedAt >= each.node.updatedAt ? newest : each), null)?.id ?? null;
}

function imageSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
      URL.revokeObjectURL(url);
    };
    image.onerror = () => {
      resolve({ width: 400, height: 300 });
      URL.revokeObjectURL(url);
    };
    image.src = url;
  });
}
