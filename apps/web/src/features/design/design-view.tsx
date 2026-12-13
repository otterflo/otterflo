import type { DesignOp } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import { KeepBar } from "@otterflo/ui/components/keep-bar";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Add01Icon, FitToScreenIcon, Redo02Icon, Undo02Icon } from "@otterflo/ui/lib/icons";
import { AgentLogo } from "@/lib/agents";
import { detectPlatform } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { TreeNode } from "@/lib/tree/tree-state";
import { Breadcrumb, FileBarControls, SaveStatus } from "@/features/files/editor/file-bar";
import { AskAboutFileButton } from "@/features/files/editor/ask-about-file";
import { FileMenu, type FileMenuEntry } from "@/features/files/editor/file-menu";
import { ViewSwitch, viewSwitchSpec } from "@/features/files/editor/view-switch";
import { OpenInDesignButton } from "./open-in-design-button";
import { DesignTaskLinks } from "./links/design-task-links";
import { AgentBanner } from "./activity/agent-banner";
import { useDesignActivity } from "./activity/use-activity";
import { useDesignPresence } from "@/features/live/design-presence";
import { DocPresence } from "@/features/live/doc-presence";
import { useLiveSession } from "@/features/live/hooks";
import { useDesignBuild } from "./activity/use-build";
import { useFrameLoaders } from "./activity/use-frame-loaders";
import { useDesignReview } from "./activity/use-review";
import type { TextEditing } from "./canvas/artboard-host";
import { withAssetUrls } from "./canvas/artboard-html";
import { Canvas, type ArtboardBadge, type CanvasArtboardView } from "./canvas/canvas";
import { CanvasController } from "./canvas/canvas-controller";
import { arrowDelta, moveOps, nudgeFlowOps, type DragSubject } from "./canvas/drag-ops";
import { fitView, nextArtboardPlace, nextZoomStep, previousZoomStep, revealRect, zoomAt, type Rect, type Viewport } from "./canvas/geometry";
import { normalizeSelection } from "./canvas/hit-test";
import { fittedImage, imageHtml, insertOps } from "./canvas/insert";
import { designKeyAction, isTypingTarget, type DesignKeyAction } from "./canvas/keys";
import { SelectionToolbar } from "./canvas/selection-toolbar";
import { DesignToolbar } from "./canvas/toolbar";
import { setDesignFocus } from "./design-focus";
import { designExtensions, type DesignApi, type DesignSelection, type DesignTool } from "./extensions";
import { HtmlView } from "./html-view";
import { Inspector } from "./inspector/inspector";
import { autoLayoutStyles, CANVAS_SECTIONS } from "./inspector/sections";
import { elementChildren, findNode, isAbsolute, parentMap } from "./layers/layer-tree";
import { LayersPanel } from "./layers/layers-panel";
import { engineFor, useDesign } from "./use-design";

// The plug-ins (brand-kit/, export/, present/, live-data/, comments/, …) register themselves.
import.meta.glob("./*/register.ts", { eager: true });

/*
 * A design open on its canvas (W105–W112, W136b; contracts/design.md, "Where a design opens"): in
 * Files, in its editor beside the tree (and the chat), with Open in Design; in Design, full width,
 * with the way back. The bar with the design's place, the toolbar, the Artboards and Layers panel,
 * the canvas, the inspector (or a plug-in's panel), and at the bottom the Keep and Rewind bar and
 * the plug-ins' bars. While an agent designs, a banner with the halftone sea sits over the canvas
 * with Stop, the sea moves beside the name of the artboard it writes, and the layers it writes
 * build in as a dot screen.
 */

const EMPTY: DesignSelection = { artboard: null, oids: [] };
const NARROW = 820;
const DESIGN_VIEWS = viewSwitchSpec("design");

/**
 * Where each open design was left, for this page's life: the view and the selection come back
 * when it is opened again, after a trip to Files or a chat.
 */
const remembered = new Map<string, { view: Viewport; selection: DesignSelection }>();

export function DesignView({
  node,
  leading,
  onAncestor,
  onOpenInDesign,
}: {
  node: TreeNode;
  /** Before the design's place in the bar: the way back (designs/design-page.tsx). */
  leading?: ReactNode;
  /** A folder in the design's place was clicked: show it in Files. */
  onAncestor?: (folder: TreeNode) => void;
  /** In Files: the bar's Open in Design, the design full width in Design. */
  onOpenInDesign?: () => void;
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
  const [editing, setEditing] = useState<TextEditing | null>(null);
  const [panning, setPanning] = useState(false);
  const [narrow, setNarrow] = useState<boolean | null>(null);
  const [openPanel, setOpenPanel] = useState<"layers" | "inspector" | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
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
  const order = useMemo(() => state.artboards.map((artboard) => artboard.id), [state.artboards]);
  const review = useDesignReview(files, order, state.artboards);

  // Layers that went away (an agent's change, someone else's save) leave the selection.
  useEffect(() => {
    if (!selection.artboard) return;
    const artboard = state.artboards.find((each) => each.id === selection.artboard);
    if (!artboard) {
      setSelection(EMPTY);
      return;
    }
    const parents = parentMap(artboard.tree);
    const kept = normalizeSelection(selection.oids, (oid) => parents.get(oid) ?? null, (oid) => parents.has(oid));
    if (kept.length !== selection.oids.length) setSelection({ artboard: kept.length ? artboard.id : null, oids: kept });
  }, [state.artboards]);

  // The chat's chip names the selected layer.
  useEffect(() => {
    const artboard = state.artboards.find((each) => each.id === selection.artboard);
    const oid = selection.oids[0];
    const layer = artboard && oid ? findNode(artboard.tree, oid) : null;
    setDesignFocus(
      node.id,
      artboard && layer ? { label: layer.label, artboard: artboard.id, oid: layer.oid === artboard.tree.root.oid ? null : layer.oid } : null,
    );
  }, [node.id, selection, state.artboards]);
  useEffect(() => () => setDesignFocus(node.id, null), [node.id]);

  // Measure before the initial zoom. Beside a chat the canvas gets the full pane and
  // Layers and Inspector open one at a time without changing the canvas transform.
  useLayoutEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const measure = () => setNarrow(element.clientWidth < NARROW);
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

  const reveal = useCallback(
    (artboard: string, oid?: string | null) => {
      const rect = oid ? controller.canvasBox(artboard, oid) : controller.rect(artboard);
      if (!rect) return;
      setView((current) => revealRect(current, rect, controller.viewportSize()));
    },
    [controller],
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
      readOnly,
      reveal,
      agentTargets: activity.targets.map((target) => ({ artboard: target.artboard, oids: target.oids, agent: target.run.agent })),
    }),
    // `fontsLoaded` and `view` change what is measured.
    [design, selection, select, tool, apply, readOnly, session, view, controller, rightPanel, reveal, activity.targets, fontsLoaded],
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

  // Open on the whole design, once its artboards have drawn: after a render of this view, or when
  // the canvas draws them in a render of its own (it reports each drawing), whichever comes last.
  // Not before there are artboards: the design reads as loaded with none while Files' tree hasn't
  // given it design.json yet, and fitting nothing then left it at 20% in the corner.
  const fitOnOpen = useRef(() => {});
  fitOnOpen.current = () => {
    if (narrow === null || fitted.current || !state.loaded || state.artboards.length === 0) return;
    const size = controller.viewportSize();
    if (size.width === 0) return;
    const all = rects();
    if (all.length < state.artboards.length) return;
    fitted.current = true;
    setView(fitView(all, size, { maxZoom: 1 }));
  };
  useLayoutEffect(() => fitOnOpen.current());
  useEffect(() => controller.onRendered(() => fitOnOpen.current()), [controller]);

  const viewportCenter = () => {
    const size = controller.viewportSize();
    return { x: size.width / 2, y: size.height / 2 };
  };

  function zoom(action: "in" | "out" | "fit" | "selection" | number) {
    const size = controller.viewportSize();
    if (action === "in") setView((current) => zoomAt(current, nextZoomStep(current.zoom), viewportCenter()));
    else if (action === "out") setView((current) => zoomAt(current, previousZoomStep(current.zoom), viewportCenter()));
    else if (action === "fit") {
      const all = rects();
      if (all.length > 0) setView(fitView(all, size, { maxZoom: 1 }));
    } else if (action === "selection") {
      const boxes = selection.artboard ? selection.oids.map((oid) => controller.canvasBox(selection.artboard!, oid)).filter((box): box is Rect => box !== null) : [];
      const target = boxes.length > 0 ? boxes : rects();
      if (target.length > 0) setView(fitView(target, size, { maxZoom: 4 }));
    } else setView((current) => zoomAt(current, action, viewportCenter()));
  }

  async function addArtboard(rect?: Rect) {
    if (readOnly) return;
    const place = rect ?? { ...nextArtboardPlace(rects()), width: 1080, height: 1080 };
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
  }

  async function deleteArtboard(id: string) {
    const name = state.artboards.find((each) => each.id === id)?.tree.name ?? "Artboard";
    const tree = state.artboards.find((each) => each.id === id)?.tree;
    const deleted = await session.deleteArtboard(id);
    setSelection(EMPTY);
    if (!deleted || !tree) return;
    toast(`Deleted “${name}”`, {
      action: {
        label: "Undo",
        onClick: () => void session.createArtboard({ id, name: deleted.name, width: tree.width ?? 1080, height: tree.height ?? 1080, x: tree.x, y: tree.y, html: deleted.html }),
      },
    });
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
        setHtmlOpen((open) => !open);
        return true;
      case "escape":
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
        if (rootSelected) {
          void session.duplicateArtboard(artboard.id).then((id) => id && setSelection({ artboard: id, oids: [id] }));
        } else {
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

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const origin = event.nativeEvent.composedPath()[0] ?? event.target;
    if (event.defaultPrevented || editing) return;
    // ⇧⌘M works from inside the HTML view's text too, to go back to the canvas.
    if (isTypingTarget(origin)) {
      if (designKeyAction(event, mac)?.type === "html") {
        event.preventDefault();
        setHtmlOpen((open) => !open);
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
    const src = await session.uploadAsset(file);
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
    for (const id of review?.created ?? []) map.set(id, { kind: "new" });
    for (const id of designing) map.set(id, { kind: "designing" });
    return map;
  }, [review?.created, designing]);
  const agentOnSelection = useMemo(() => {
    for (const target of activity.targets) {
      if (target.artboard === selection.artboard && target.oids.some((oid) => selection.oids.includes(oid))) return target.run.agent.name;
    }
    return null;
  }, [activity.targets, selection]);

  const [reviewIndex, setReviewIndex] = useState(-1);
  function step(direction: 1 | -1) {
    const list = review?.artboards ?? [];
    if (list.length === 0) return;
    const next = (reviewIndex + direction + list.length) % list.length;
    setReviewIndex(next);
    const id = list[next]!;
    setSelection({ artboard: id, oids: [id] });
    reveal(id);
  }

  const panel = rightPanel === "inspector" ? null : extensions.rightPanels.find((each) => each.id === rightPanel);
  const compactPanel = panel ? null : openPanel;
  function togglePanel(next: "layers" | "inspector") {
    if (panel) setRightPanel("inspector");
    setOpenPanel(compactPanel === next ? null : next);
  }
  const currentArtboard = state.artboards.find((each) => each.id === selection.artboard) ?? state.artboards[0] ?? null;
  // The design's own items, first in the bar's ···.
  const designItems: FileMenuEntry[] = [
    { id: "undo", label: "Undo", icon: Undo02Icon, shortcut: "mod+z", disabled: !state.canUndo || readOnly, onSelect: () => session.undo(selection.artboard) },
    { id: "redo", label: "Redo", icon: Redo02Icon, shortcut: "shift+mod+z", disabled: !state.canRedo || readOnly, onSelect: () => session.redo(selection.artboard) },
    { id: "new-artboard", label: "New artboard", icon: Add01Icon, disabled: readOnly, onSelect: () => void addArtboard() },
    { id: "zoom-fit", label: "Zoom to fit", icon: FitToScreenIcon, shortcut: "shift+1", onSelect: () => zoom("fit") },
  ];

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onKeyUp={(event) => {
        if (event.key === " ") setPanning(false);
      }}
      onBlur={() => setPanning(false)}
      className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
    >
      {/* The bar every file has (First Light, "File header (unified)"): Design | HTML, Open in Design in Files, and the design's own items first in ···. */}
      <Breadcrumb
        node={node}
        leading={leading}
        onAncestor={onAncestor}
        className={cn("border-b border-border pr-2", leading ? "pl-2" : "pl-4")}
        trailing={
          <FileBarControls
            // Who's here, and the follow chip (the live view).
            presence={<DocPresence nodeId={node.id} />}
            saved={!readOnly ? <SaveStatus status={state.saveState} onRetry={state.saveState === "unsaved" ? () => session.flush() : undefined} /> : null}
            // ⇧⌘M is the canvas's own key (onKeyDown, "html"), so the switch only shows it.
            viewSwitch={<ViewSwitch spec={DESIGN_VIEWS} value={htmlOpen ? "source" : "rich"} onChange={(next) => setHtmlOpen(next === "source")} bindShortcut={false} />}
            action={onOpenInDesign ? <OpenInDesignButton onClick={onOpenInDesign} /> : null}
            ask={<AskAboutFileButton node={node} />}
            more={<FileMenu node={node} extra={[designItems]} />}
          />
        }
      />
      {/* Which tasks it is for (board 3RXY-0). */}
      <DesignTaskLinks node={node} readOnly={readOnly} />
      <DesignToolbar
        panels={narrow ? { open: compactPanel, toggle: togglePanel } : undefined}
        tool={tool}
        readOnly={readOnly}
        onTool={(next) => (next === "image" ? imageInput.current?.click() : setTool(next))}
        zoom={view.zoom}
        onZoom={zoom}
        actions={extensions.toolbarActions.map((action) => (
          <action.Component key={action.id} api={api} />
        ))}
      />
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
        {!narrow || compactPanel === "layers" ? (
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
            created={review?.created ?? new Set()}
            changed={review?.changed ?? new Set()}
          />
        ) : null}
        <div className="@container/canvas relative flex min-w-0 flex-1 flex-col">
          {htmlOpen ? (
            <HtmlView artboard={currentArtboard} readOnly={readOnly} onChange={(id, html) => session.replaceHtml(id, html)} />
          ) : !state.loaded && state.artboards.length === 0 ? (
            <div className="flex flex-1 items-center justify-center bg-muted dark:bg-sidebar" aria-busy="true" aria-label="Loading">
              <Skeleton className="size-40" />
            </div>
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
              layoutKey={fontsLoaded}
              onPointerDownCapture={() => rootRef.current?.focus({ preventScroll: true })}
            />
          )}
          {state.loaded && state.artboards.length === 0 && !htmlOpen ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="pointer-events-auto flex flex-col items-center gap-2 text-xs text-muted-foreground">
                No artboards yet.
                {!readOnly ? (
                  <Button size="sm" variant="outline" onClick={() => void addArtboard()}>
                    New artboard
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
          {activity.banner && !htmlOpen ? (
            <div className="pointer-events-none absolute inset-x-3 top-3 z-10">
              <AgentBanner text={activity.banner} onStop={activity.stop} stopping={activity.stopping} />
            </div>
          ) : null}
          <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex flex-col items-center gap-2">
            {!htmlOpen && !editing && !panel && (!narrow || !compactPanel) ? <SelectionToolbar api={api} controller={controller} /> : null}
            {/* The board's bar (First Light, "Design canvas"): only for the person the agent worked for. */}
            {review?.reviewer ? (
              <KeepBar
                layout="card"
                className="pointer-events-auto w-[calc(100%-2rem)]"
                agent={review.review.agent ? <AgentLogo agent={{ id: review.review.agent.id, logo: review.review.agent.id }} size={24} builtInMark="sparkle" /> : undefined}
                count={Math.max(review.artboards.length, 1)}
                summary={review.summary}
                onPrevious={review.artboards.length > 1 ? () => step(-1) : undefined}
                onNext={review.artboards.length > 1 ? () => step(1) : undefined}
                onRewind={() => void review.rewind()}
                onKeep={() => void review.keep()}
                rewinding={review.rewinding}
                keeping={review.keeping}
              />
            ) : null}
            {extensions.bottomBars.map((bar) => (
              <div key={bar.id} className="pointer-events-auto">
                <bar.Component api={api} />
              </div>
            ))}
          </div>
        </div>
        {panel ? (
          <aside aria-label={panel.title} className="flex w-68 shrink-0 flex-col overflow-hidden border-l border-border bg-background">
            <panel.Component api={api} />
          </aside>
        ) : !narrow || compactPanel === "inspector" ? (
          <Inspector api={api} sections={sections} agent={agentOnSelection} floating={!!narrow} />
        ) : null}
      </div>
    </div>
  );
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
