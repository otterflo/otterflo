import type { DesignOp, ParsedArtboard, ParsedNode } from "@otterflo/design";
import { cn } from "@otterflo/ui/lib/utils";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { BuildPhase } from "../activity/build-state";
import type { FrameLoaderPhase } from "../activity/frame-loaders";
import type { ArtboardOverlay, CanvasClick, CanvasPlace, DesignApi, DesignSelection, DesignTool } from "../extensions";
import { elementChildren, isAbsolute } from "../layers/layer-tree";
import { ArtboardHost, type TextEditing } from "./artboard-host";
import { ArtboardLabel, LABEL_GAP } from "./artboard-label";
import { keptAsDrawn, putBack, type AsDrawn } from "./as-drawn";
import type { CanvasController } from "./canvas-controller";
import { CanvasMenu, type CanvasAction, type MenuTarget } from "./canvas-menu";
import { HANDLES, moveOps, reorderIndex, reorderOps, resizeOps, type DragSubject, type FlowSibling, type Handle } from "./drag-ops";
import { rectFromPoints, rectToScreen, toCanvas, toScreen, wheelView, type Point, type Rect, type Viewport } from "./geometry";
import { chainTo, deeperTarget, pickTarget, pickThrough } from "./hit-test";
import { drawnRect, frameHtml, insertOps, textHtml } from "./insert";

/*
 * The canvas (W105, W106): artboards on an endless surface, zoomed and panned; their names over them;
 * a line around what is under the pointer and a ring around what is picked, both in the main color;
 * corners to pull, with the size while they are; dragging to move (artboards and absolute layers) or
 * reorder (layers in the flow); the drawing tools; double-click into frames and text; a right click for
 * what can be done with the thing under it (./canvas-menu.tsx).
 * Agents' cursors and outlines draw on top, in the design mark's blue. While an agent writes
 * an artboard, the dots move beside its name (the frame loader), then lie still and
 * fade; the layers it writes build in as a dot screen (activity/build-state.ts).
 */

export interface CanvasArtboardView {
  id: string;
  tree: ParsedArtboard;
  /** What the shadow root draws: sanitized, transformed, with blob: URLs. */
  shown: string;
}

export interface AgentMark {
  artboard: string | null;
  oids: readonly string[];
  name: string;
}

/** Someone else on the design (the live view, features/live/design-presence.ts): their pointer and selected layers. */
export interface PersonMark {
  key: string;
  name: string;
  color: string;
  /** In canvas pixels, the space artboards are placed in. */
  pointer: Point | null;
  artboard: string | null;
  oids: readonly string[];
}

export interface ArtboardBadge {
  kind: "designing" | "new";
}

type Gesture =
  | { kind: "pan"; start: Point; view: Viewport }
  | {
      kind: "press";
      start: Point;
      artboard: string;
      oid: string;
      subject: DragSubject;
      moved: boolean;
      flow: { parent: string; siblings: FlowSibling[]; axis: "x" | "y" } | null;
      /** The layer of a picked artboard that the press was on: picked when it is let go without a drag. */
      through: string | null;
      drawn: AsDrawn | null;
    }
  | { kind: "resize"; start: Point; artboard: string; handle: Handle; subject: DragSubject; moved: boolean; drawn: AsDrawn | null }
  | { kind: "draw"; start: Point; tool: "frame" | "rectangle"; artboard: string | null; parent: string | null };

type Preview =
  | { kind: "artboard"; artboard: string; dx: number; dy: number }
  | { kind: "element"; artboard: string; oid: string; dx: number; dy: number }
  | { kind: "resize"; artboard: string; oid: string; box: Rect; root: boolean }
  | { kind: "reorder"; artboard: string; line: Rect }
  | { kind: "draw"; rect: Rect };

export interface CanvasProps {
  controller: CanvasController;
  api: DesignApi;
  artboards: readonly CanvasArtboardView[];
  css: string;
  view: Viewport;
  setView: (view: Viewport | ((view: Viewport) => Viewport)) => void;
  selection: DesignSelection;
  select: (selection: DesignSelection) => void;
  tool: DesignTool;
  setTool: (tool: DesignTool) => void;
  readOnly: boolean;
  apply: (artboard: string, ops: DesignOp[]) => { created: string[] } | null;
  editing: TextEditing | null;
  setEditing: (editing: TextEditing | null) => void;
  panning: boolean;
  canvasClicks: readonly CanvasClick[];
  overlays: readonly ArtboardOverlay[];
  agents: readonly AgentMark[];
  /** People in the design's presence room, in their colors (agents keep their blue cursors). */
  people?: readonly PersonMark[];
  /** Where this person's pointer is, in canvas pixels, and the artboard under it; null when it leaves. */
  onPointer?: (point: Point | null, artboard: string | null) => void;
  badges: ReadonlyMap<string, ArtboardBadge>;
  /** The frame loader beside each artboard's name while an agent writes it (activity/frame-loaders.ts). */
  frameLoaders?: ReadonlyMap<string, FrameLoaderPhase>;
  /** Each artboard's layers being built and their phases (activity/build-state.ts). */
  buildOf?: (artboard: string) => ReadonlyMap<string, BuildPhase>;
  /** An artboard was drawn again, holding these oids. */
  onArtboardDrawn?: (artboard: string, has: (oid: string) => boolean) => void;
  /** The frame tool on empty canvas makes an artboard. */
  createArtboard: (rect: Rect) => void;
  /** The artboard whose name is being changed, over its corner. A double click on a name asks for it. */
  renaming?: string | null;
  setRenaming?: (artboard: string | null) => void;
  /** What its right-click menu does. */
  menu: { ask: string; byHand: boolean; onAction: (action: CanvasAction, target: MenuTarget) => void };
  /** Bumped when something outside the canvas changes what is drawn (fonts loading). */
  layoutKey: number;
  onPointerDownCapture?: () => void;
  /** What stands at the one thing that is picked (./ask-at-picked.tsx), beside the canvas's own element. It moves with the ring. */
  atPicked?: (picked: PickedPlace | null) => ReactNode;
}

/** Where the one picked thing is, in the viewport's pixels. */
export interface PickedPlace {
  thing: Rect;
  artboard: Rect;
  isArtboard: boolean;
  /** It is being dragged or resized, or something is drawn. */
  isMoving: boolean;
}

interface Indexed {
  node: ParsedNode;
  parent: string | null;
}

function indexTree(tree: ParsedArtboard): Map<string, Indexed> {
  const map = new Map<string, Indexed>();
  const visit = (node: ParsedNode, parent: string | null) => {
    map.set(node.oid, { node, parent });
    for (const child of elementChildren(node)) visit(child, node.oid);
  };
  visit(tree.root, null);
  return map;
}

export function Canvas(props: CanvasProps) {
  const { controller, artboards, view, setView, selection, select, tool, readOnly, editing, setEditing } = props;
  const viewportRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  /**
   * What the last press was on. A double click can't tell: by then the canvas holds the pointer and is its
   * target. Nor can a long press, which comes with no place.
   */
  const pressed = useRef<{ label: string | null; hit: { artboard: string; chain: string[] } | null; point: Point; pointer: number } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [hover, setHover] = useState<{ artboard: string; oid: string } | null>(null);
  const [, remeasure] = useReducer((count: number) => count + 1, 0);
  const latest = useRef(props);
  latest.current = props;

  controller.view = view;
  const indexes = useMemo(() => new Map(artboards.map((artboard) => [artboard.id, indexTree(artboard.tree)])), [artboards]);
  for (const artboard of artboards) controller.places.set(artboard.id, { x: artboard.tree.x, y: artboard.tree.y });

  useLayoutEffect(() => {
    controller.viewport = viewportRef.current;
  }, [controller]);
  useEffect(() => controller.onRendered(remeasure), [controller]);
  useLayoutEffect(() => remeasure(), [view, props.layoutKey]);
  // What stands on the canvas keeps inside it when it gets smaller, also with the view as it was.
  useEffect(() => {
    if (!viewportRef.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(remeasure);
    observer.observe(viewportRef.current);
    return () => observer.disconnect();
  }, []);

  // Wheel and trackpad: pinch zooms, scrolling pans. Not passive, so the page doesn't zoom too.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const anchor = controller.local(event);
      latest.current.setView((current) => wheelView(current, event, anchor, controller.viewportSize()));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [controller]);

  /** Keeps the pointer's moves coming while it drags outside the canvas. */
  function capture(pointerId: number) {
    try {
      viewportRef.current?.setPointerCapture(pointerId);
    } catch {
      // A pointer the browser no longer tracks: the drag still works inside the canvas.
    }
  }

  function release(pointerId: number) {
    try {
      if (viewportRef.current?.hasPointerCapture(pointerId)) viewportRef.current.releasePointerCapture(pointerId);
    } catch {
      // The pointer is gone already.
    }
  }

  const parentOf = useCallback(
    (artboard: string) => (oid: string) => indexes.get(artboard)?.get(oid)?.parent ?? null,
    [indexes],
  );

  /** The artboard and the layers under the pointer, root first; text and vectors are leaves. */
  function hitAt(event: { composedPath(): EventTarget[] }): { artboard: string; chain: string[] } | null {
    const oids: string[] = [];
    let artboard: string | null = null;
    for (const item of event.composedPath()) {
      if (!(item instanceof Element)) continue;
      const host = item.getAttribute("data-artboard-host");
      if (host) {
        artboard = host;
        break;
      }
      const oid = item.getAttribute("data-oid");
      if (oid) oids.push(oid);
    }
    if (!artboard) return null;
    const index = indexes.get(artboard);
    const chain: string[] = [];
    for (const oid of oids.reverse()) {
      const entry = index?.get(oid);
      if (!entry) continue;
      chain.push(oid);
      if (entry.node.kind === "text" || entry.node.kind === "vector" || entry.node.kind === "image") break;
    }
    return chain.length > 0 ? { artboard, chain } : null;
  }

  function subjectFor(artboard: string, oid: string): DragSubject | null {
    const entry = indexes.get(artboard)?.get(oid);
    const tree = artboards.find((each) => each.id === artboard)?.tree;
    if (!entry || !tree) return null;
    if (entry.parent === null) {
      const size = controller.size(artboard) ?? { width: tree.width ?? 0, height: tree.height ?? 0 };
      return { oid, artboard: true, absolute: false, box: { x: tree.x, y: tree.y, ...size }, styles: entry.node.styles };
    }
    const box = controller.measure(artboard, oid);
    if (!box) return null;
    const absolute = isAbsolute(entry.node);
    let offset: DragSubject["offset"];
    if (absolute) {
      const element = controller.element(artboard, oid) as HTMLElement | null;
      const container = element?.offsetParent as HTMLElement | null;
      const parentBox = container && container.getAttribute("data-oid") ? controller.measure(artboard, container.getAttribute("data-oid")!) : { x: 0, y: 0, width: controller.size(artboard)?.width ?? 0, height: controller.size(artboard)?.height ?? 0 };
      if (parentBox) {
        offset = {
          left: box.x - parentBox.x,
          top: box.y - parentBox.y,
          right: parentBox.x + parentBox.width - (box.x + box.width),
          bottom: parentBox.y + parentBox.height - (box.y + box.height),
        };
      }
    }
    return { oid, artboard: false, absolute, box, styles: entry.node.styles, offset };
  }

  function flowOf(artboard: string, oid: string): { parent: string; siblings: FlowSibling[]; axis: "x" | "y" } | null {
    const entry = indexes.get(artboard)?.get(oid);
    if (!entry || entry.parent === null || isAbsolute(entry.node)) return null;
    const parent = indexes.get(artboard)?.get(entry.parent);
    if (!parent) return null;
    const siblings = elementChildren(parent.node)
      .filter((child) => !isAbsolute(child))
      .map((child) => ({ oid: child.oid, box: controller.measure(artboard, child.oid) }))
      .filter((sibling): sibling is FlowSibling => sibling.box !== null);
    return { parent: entry.parent, siblings, axis: controller.axisOf(artboard, entry.parent) };
  }

  /** The deepest frame (or the artboard) under the pointer, for new layers. */
  function containerAt(hit: { artboard: string; chain: string[] }): string {
    const index = indexes.get(hit.artboard);
    for (let at = hit.chain.length - 1; at >= 0; at -= 1) {
      const node = index?.get(hit.chain[at]!)?.node;
      if (node && (node.kind === "frame" || node.kind === "artboard")) return node.oid;
    }
    return hit.chain[0]!;
  }

  function insertDrawn(artboard: string, parent: string, canvasRect: Rect, make: (rect: Rect) => string): void {
    const place = controller.places.get(artboard) ?? { x: 0, y: 0 };
    const parentBox = controller.measure(artboard, parent) ?? { x: 0, y: 0, width: 0, height: 0 };
    const root = indexes.get(artboard)?.get(parent)?.parent === null;
    const rect = { ...canvasRect, x: canvasRect.x - place.x - parentBox.x, y: canvasRect.y - place.y - parentBox.y };
    const ops = insertOps(parent, make(rect), { root, parentPositioned: !controller.isStatic(artboard, parent) });
    const result = props.apply(artboard, ops);
    const created = result?.created[0];
    if (created) select({ artboard, oids: [created] });
  }

  /** The place under the pointer, on the deepest layer there: what a comment is pinned to. */
  function placeOf({ artboard, chain }: { artboard: string; chain: string[] }, point: Point): CanvasPlace {
    const oid = chain[chain.length - 1]!;
    const box = controller.measure(artboard, oid);
    const place = controller.places.get(artboard) ?? { x: 0, y: 0 };
    const at = toCanvas(view, point);
    return { artboard, oid: oid === chain[0] ? null : oid, x: Math.round(at.x - place.x - (box?.x ?? 0)), y: Math.round(at.y - place.y - (box?.y ?? 0)) };
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    // A press in the text being edited is the text's own: it moves the cursor.
    if (editing && isPressIn(event.nativeEvent, editing.oid)) return;
    // Anywhere else it ends the edit. A right click opens its menu as well.
    props.onPointerDownCapture?.();
    if (editing && event.button !== 2) return;
    const point = controller.local(event);
    const canvasPoint = toCanvas(view, point);
    if (event.button === 1 || (event.button === 0 && props.panning)) {
      gesture.current = { kind: "pan", start: point, view };
      capture(event.pointerId);
      event.preventDefault();
      return;
    }

    const target = event.target as HTMLElement;
    const handle = target.closest?.("[data-handle]")?.getAttribute("data-handle") as Handle | null | undefined;
    const label = target.closest?.("[data-label-artboard]")?.getAttribute("data-label-artboard") ?? null;
    const labelRoot = label ? artboards.find((artboard) => artboard.id === label)?.tree.root.oid : undefined;
    const hit =
      // A corner to pull lies over what is picked, and is part of it.
      handle && selection.artboard && selection.oids[0]
        ? { artboard: selection.artboard, chain: chainTo(selection.oids[0], parentOf(selection.artboard)) }
        : label && labelRoot
          ? { artboard: label, chain: [labelRoot] }
          : hitAt(event.nativeEvent);
    pressed.current = { label, hit, point, pointer: event.pointerId };
    if (event.button !== 0) return;

    if (handle && selection.artboard && selection.oids.length === 1 && !readOnly) {
      const subject = subjectFor(selection.artboard, selection.oids[0]!);
      if (subject) {
        gesture.current = { kind: "resize", start: point, artboard: selection.artboard, handle, subject, moved: false, drawn: null };
        capture(event.pointerId);
        event.preventDefault();
      }
      return;
    }

    if (tool === "comment") {
      if (!hit) return;
      for (const click of props.canvasClicks) if (click.tool === "comment") click.onClick(props.api, placeOf(hit, point));
      return;
    }

    if (readOnly && tool !== "move") return;

    if (tool === "text") {
      if (!hit) return;
      const parent = containerAt(hit);
      const place = controller.places.get(hit.artboard) ?? { x: 0, y: 0 };
      const parentBox = controller.measure(hit.artboard, parent) ?? { x: 0, y: 0, width: 0, height: 0 };
      const at = { x: canvasPoint.x - place.x - parentBox.x, y: canvasPoint.y - place.y - parentBox.y - 20 };
      const root = indexes.get(hit.artboard)?.get(parent)?.parent === null;
      const result = props.apply(hit.artboard, insertOps(parent, textHtml(at), { root, parentPositioned: !controller.isStatic(hit.artboard, parent) }));
      const created = result?.created[0];
      props.setTool("move");
      if (created) {
        select({ artboard: hit.artboard, oids: [created] });
        setEditing({ artboard: hit.artboard, oid: created });
      }
      event.preventDefault();
      return;
    }

    if (tool === "frame" || tool === "rectangle") {
      gesture.current = { kind: "draw", start: canvasPoint, tool, artboard: hit?.artboard ?? null, parent: hit ? containerAt(hit) : null };
      capture(event.pointerId);
      event.preventDefault();
      return;
    }

    // The move tool.
    if (!hit) {
      if (!event.shiftKey) select({ artboard: null, oids: [] });
      return;
    }
    const current = selection.artboard === hit.artboard ? selection.oids : [];
    const picked = label ? hit.chain[0]! : pickTarget(hit.chain, current, parentOf(hit.artboard), event.metaKey || event.ctrlKey);
    if (!picked) return;
    let next: DesignSelection | null = null;
    if (event.shiftKey && selection.artboard === hit.artboard) {
      const oids = current.includes(picked) ? current.filter((oid) => oid !== picked) : [...current, picked];
      next = { artboard: hit.artboard, oids };
    } else if (!current.includes(picked)) {
      next = { artboard: hit.artboard, oids: [picked] };
    }
    if (next) select(next);
    const subject = subjectFor(hit.artboard, picked);
    if (!subject) return;
    const through = next || label || event.shiftKey ? picked : pickThrough(hit.chain, current, parentOf(hit.artboard));
    gesture.current = {
      kind: "press",
      start: point,
      artboard: hit.artboard,
      oid: picked,
      subject,
      moved: false,
      flow: subject.artboard || subject.absolute ? null : flowOf(hit.artboard, picked),
      through: through === picked ? null : through,
      drawn: null,
    };
    capture(event.pointerId);
  }

  /**
   * The keyboard stays where the press put it. Left to itself, the browser would hand it to a button that is
   * only drawn, and take it back from the field a comment's pin has just opened.
   */
  function onMouseDown(event: React.MouseEvent<HTMLDivElement>) {
    if (editing || (event.target as HTMLElement).closest?.("button, input, textarea")) return;
    event.preventDefault();
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    const point = controller.local(event);
    if (props.onPointer) props.onPointer(toCanvas(view, point), hitAt(event.nativeEvent)?.artboard ?? null);
    if (!current) {
      if (tool !== "move" || props.panning || editing) {
        if (hover) setHover(null);
        return;
      }
      const hit = hitAt(event.nativeEvent);
      const oid = hit ? pickThrough(hit.chain, selection.artboard === hit.artboard ? selection.oids : [], parentOf(hit.artboard), event.metaKey || event.ctrlKey) : null;
      const next = hit && oid ? { artboard: hit.artboard, oid } : null;
      if (next?.artboard !== hover?.artboard || next?.oid !== hover?.oid) setHover(next);
      return;
    }
    const dx = (point.x - current.start.x) / view.zoom;
    const dy = (point.y - current.start.y) / view.zoom;
    switch (current.kind) {
      case "pan":
        setView({ ...current.view, x: current.view.x + point.x - current.start.x, y: current.view.y + point.y - current.start.y });
        return;
      case "press": {
        if (readOnly) return;
        if (!current.moved && Math.hypot(point.x - current.start.x, point.y - current.start.y) < 3) return;
        current.moved = true;
        if (hover) setHover(null);
        if (current.subject.artboard) {
          setPreview({ kind: "artboard", artboard: current.artboard, dx: Math.round(dx), dy: Math.round(dy) });
        } else if (current.subject.absolute) {
          const element = controller.element(current.artboard, current.oid) as HTMLElement | SVGElement | null;
          if (element) {
            current.drawn = keptAsDrawn(element, current.drawn);
            element.style.translate = `${Math.round(dx)}px ${Math.round(dy)}px`;
          }
          setPreview({ kind: "element", artboard: current.artboard, oid: current.oid, dx: Math.round(dx), dy: Math.round(dy) });
        } else if (current.flow) {
          const place = controller.places.get(current.artboard) ?? { x: 0, y: 0 };
          const pointer = { x: toCanvas(view, point).x - place.x, y: toCanvas(view, point).y - place.y };
          const index = reorderIndex(current.flow.siblings, current.oid, pointer, current.flow.axis);
          const others = current.flow.siblings.filter((sibling) => sibling.oid !== current.oid);
          const before = others[index];
          const after = others[index - 1];
          const parentBox = controller.measure(current.artboard, current.flow.parent);
          if (!parentBox) return;
          const horizontal = current.flow.axis === "x";
          const at = before ? (horizontal ? before.box.x : before.box.y) - 2 : after ? (horizontal ? after.box.x + after.box.width : after.box.y + after.box.height) + 1 : horizontal ? parentBox.x : parentBox.y;
          setPreview({
            kind: "reorder",
            artboard: current.artboard,
            line: horizontal ? { x: at, y: parentBox.y, width: 0, height: parentBox.height } : { x: parentBox.x, y: at, width: parentBox.width, height: 0 },
          });
        }
        return;
      }
      case "resize": {
        if (!current.moved && Math.hypot(point.x - current.start.x, point.y - current.start.y) < 3) return;
        current.moved = true;
        const { box, ops } = resizeOps(current.subject, current.handle, { x: dx, y: dy }, event.shiftKey);
        if (!current.subject.artboard) {
          const element = controller.element(current.artboard, current.subject.oid) as HTMLElement | SVGElement | null;
          if (element) {
            current.drawn = keptAsDrawn(element, current.drawn);
            // What it isn't pulled by now, it may have been a moment ago.
            putBack(current.drawn);
            const styles = ops[0]?.op === "styles" ? ops[0].styles : {};
            for (const [property, value] of Object.entries(styles)) if (value !== null) element.style.setProperty(property, value);
          }
        } else {
          const root = controller.root(current.artboard);
          if (root) {
            current.drawn = keptAsDrawn(root, current.drawn);
            root.style.width = `${box.width}px`;
            root.style.height = `${box.height}px`;
          }
        }
        setPreview({ kind: "resize", artboard: current.artboard, oid: current.subject.oid, box, root: current.subject.artboard });
        return;
      }
      case "draw": {
        const rect = rectFromPoints(current.start, toCanvas(view, point));
        setPreview({ kind: "draw", rect });
        return;
      }
    }
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    gesture.current = null;
    release(event.pointerId);
    if (!current) return;
    const point = controller.local(event);
    const dx = (point.x - current.start.x) / view.zoom;
    const dy = (point.y - current.start.y) / view.zoom;
    setPreview(null);
    switch (current.kind) {
      case "press": {
        if (!current.moved) {
          if (current.through) select({ artboard: current.artboard, oids: [current.through] });
          return;
        }
        if (readOnly) return;
        let ops: DesignOp[] = [];
        if (current.subject.artboard || current.subject.absolute) {
          putBack(current.drawn);
          ops = moveOps(current.subject, { x: dx, y: dy });
        } else if (current.flow) {
          const place = controller.places.get(current.artboard) ?? { x: 0, y: 0 };
          const canvasPoint = toCanvas(view, point);
          const index = reorderIndex(current.flow.siblings, current.oid, { x: canvasPoint.x - place.x, y: canvasPoint.y - place.y }, current.flow.axis);
          // The flow's siblings may not be all the parent's elements (absolute ones are left out): count among all.
          const parentNode = indexes.get(current.artboard)?.get(current.flow.parent)?.node;
          const all = parentNode ? elementChildren(parentNode).map((child) => child.oid).filter((oid) => oid !== current.oid) : [];
          const others = current.flow.siblings.filter((sibling) => sibling.oid !== current.oid);
          const anchor = others[index]?.oid;
          const realIndex = anchor ? all.indexOf(anchor) : all.length;
          ops = reorderOps(parentNode ? elementChildren(parentNode).map((child) => child.oid) : [], current.oid, current.flow.parent, realIndex);
        }
        if (ops.length > 0) props.apply(current.artboard, ops);
        else controller.rendered();
        return;
      }
      case "resize": {
        // A click on an edge changes nothing.
        if (!current.moved) return;
        const { ops } = resizeOps(current.subject, current.handle, { x: dx, y: dy }, event.shiftKey);
        if (ops.length > 0) props.apply(current.artboard, ops);
        else {
          putBack(current.drawn);
          remeasure();
        }
        return;
      }
      case "draw": {
        const rect = drawnRect(rectFromPoints(current.start, toCanvas(view, point)));
        if (current.artboard && current.parent) insertDrawn(current.artboard, current.parent, rect, (local) => frameHtml(current.tool, local));
        else if (current.tool === "frame") props.createArtboard(rect);
        props.setTool("move");
        return;
      }
      case "pan":
        return;
    }
  }

  /** What is being moved, pulled or drawn is let go as it was before. False when nothing is. */
  function letGo(): boolean {
    const current = gesture.current;
    if (!current || current.kind === "pan" || (current.kind === "press" && !current.moved)) return false;
    gesture.current = null;
    if (pressed.current) release(pressed.current.pointer);
    if (current.kind !== "draw") putBack(current.drawn);
    setPreview(null);
    remeasure();
    return true;
  }
  useLayoutEffect(() => {
    controller.letGo = letGo;
  });

  /** The system took the pointer: nobody let go of anything. */
  function onPointerCancel() {
    letGo();
    gesture.current = null;
  }

  function onDoubleClick() {
    if (tool !== "move" || editing || !pressed.current) return;
    const { label, hit } = pressed.current;
    if (label) {
      if (!readOnly) props.setRenaming?.(label);
      return;
    }
    if (!hit) return;
    const current = selection.artboard === hit.artboard ? selection.oids : [];
    const target = deeperTarget(hit.chain, current, parentOf(hit.artboard));
    if (!target) return;
    const node = indexes.get(hit.artboard)?.get(target)?.node;
    select({ artboard: hit.artboard, oids: [target] });
    if (node?.kind === "text" && !readOnly && (current.includes(target) || hit.chain[hit.chain.length - 1] === target)) {
      setEditing({ artboard: hit.artboard, oid: target });
    }
  }

  /** What a right click or a long press was on. It picks what a click would, and leaves what is picked already. */
  function menuTarget(event: Event): MenuTarget | null {
    const press = pressed.current;
    // A comment's pin has no menu, and neither has the middle of a drag.
    const dragging = gesture.current && !(gesture.current.kind === "press" && !gesture.current.moved);
    if (!press || dragging || (event.target as Element | null)?.closest?.("button")) return null;
    // Held still, a press is the menu's from here on: moving on doesn't drag what lies under it.
    gesture.current = null;
    release(press.pointer);
    setHover(null);
    if (!press.hit) {
      select({ artboard: null, oids: [] });
      return { on: "ground" };
    }
    const { artboard, chain } = press.hit;
    const current = selection.artboard === artboard ? selection.oids : [];
    const picked = press.label ? chain[0]! : pickThrough(chain, current, parentOf(artboard))!;
    const oids = current.includes(picked) ? current : [picked];
    if (oids !== current) select({ artboard, oids });
    return { on: oids.includes(chain[0]!) ? "artboard" : "layers", artboard, place: placeOf(press.hit, press.point) };
  }

  const commitText = useCallback(
    (artboard: string, oid: string, text: string | null) => {
      latest.current.setEditing(null);
      if (text !== null) latest.current.apply(artboard, [{ op: "text", oid, text }]);
    },
    [],
  );
  const drawn = useCallback((artboard: string, has: (oid: string) => boolean) => latest.current.onArtboardDrawn?.(artboard, has), []);

  // What the overlays draw, measured from the drawn DOM after each render.
  const screenBox = (artboard: string, oid: string): Rect | null => {
    const box = controller.canvasBox(artboard, oid);
    if (!box) return null;
    // A dragged artboard moves its layers' boxes with it; a dragged layer is measured where it shows.
    if (preview?.kind === "artboard" && preview.artboard === artboard) {
      box.x += preview.dx;
      box.y += preview.dy;
    }
    return rectToScreen(view, box);
  };

  const selectedBoxes = selection.artboard
    ? selection.oids.map((oid) => ({ oid, box: screenBox(selection.artboard!, oid) })).filter((entry): entry is { oid: string; box: Rect } => entry.box !== null)
    : [];
  const resizeBox = preview?.kind === "resize" ? rectToScreen(view, preview.root ? preview.box : offsetBy(preview.box, controller.places.get(preview.artboard))) : null;
  const single = selectedBoxes.length === 1 ? (resizeBox ?? selectedBoxes[0]!.box) : null;
  // Things are lined up by the ring while they move and with the tools on: then it is exactly on the edge.
  const ringGap = preview || props.menu.byHand ? 0 : RING_GAP;
  const hoverBox = hover && !(selection.artboard === hover.artboard && selection.oids.includes(hover.oid)) ? screenBox(hover.artboard, hover.oid) : null;

  const pickedOn = single && selection.artboard ? controller.rect(selection.artboard) : null;
  const picked =
    single && pickedOn
      ? { thing: single, artboard: rectToScreen(view, pickedOn), isArtboard: indexes.get(selection.artboard!)?.get(selection.oids[0]!)?.parent === null, isMoving: preview !== null }
      : null;

  const cursor = props.panning ? (gesture.current?.kind === "pan" ? "grabbing" : "grab") : tool === "text" ? "text" : tool === "frame" || tool === "rectangle" || tool === "comment" ? "crosshair" : "default";

  return (
    <>
      <CanvasMenu find={menuTarget} disabled={editing !== null || Boolean(props.renaming)} canEdit={!readOnly} {...props.menu}>
        <div
          ref={viewportRef}
          role="application"
          aria-label="Canvas"
          className="relative min-h-0 min-w-0 flex-1 touch-none overflow-hidden bg-canvas select-none"
          style={{ cursor }}
          onPointerDownCapture={() => {
            // A press that something on the canvas keeps for itself, a comment's pin, is on nothing of the design.
            pressed.current = null;
          }}
          onPointerDown={onPointerDown}
          onMouseDown={onMouseDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onPointerLeave={() => {
            setHover(null);
            props.onPointer?.(null, null);
          }}
          onDoubleClick={onDoubleClick}
        >
          <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
            {artboards.map((artboard) => {
              const moving = preview?.kind === "artboard" && preview.artboard === artboard.id ? preview : null;
              return (
                <ArtboardHost
                  key={artboard.id}
                  id={artboard.id}
                  html={artboard.shown}
                  css={props.css}
                  x={artboard.tree.x + (moving?.dx ?? 0)}
                  y={artboard.tree.y + (moving?.dy ?? 0)}
                  editing={editing?.artboard === artboard.id ? editing.oid : null}
                  controller={controller}
                  onCommitText={commitText}
                  build={props.buildOf?.(artboard.id)}
                  onDrawn={drawn}
                />
              );
            })}
            {props.overlays.length > 0
              ? artboards.map((artboard) => {
                  const size = controller.size(artboard.id);
                  if (!size) return null;
                  return (
                    <div
                      key={artboard.id}
                      className="pointer-events-none absolute"
                      style={{ left: artboard.tree.x, top: artboard.tree.y, width: size.width, height: size.height }}
                    >
                      {props.overlays.map((overlay) => (
                        <overlay.Component key={overlay.id} api={props.api} artboard={artboard.id} />
                      ))}
                    </div>
                  );
                })
              : null}
          </div>

          {/* Labels and outlines in the viewport's pixels, so they stay one size at any zoom. */}
          <div className="pointer-events-none absolute inset-0">
            {artboards.map((artboard, index) => {
              const rect = controller.rect(artboard.id);
              if (!rect) return null;
              const moving = preview?.kind === "artboard" && preview.artboard === artboard.id ? preview : null;
              const screen = rectToScreen(view, { ...rect, x: rect.x + (moving?.dx ?? 0), y: rect.y + (moving?.dy ?? 0) });
              const selected = selection.artboard === artboard.id && selection.oids.includes(artboard.tree.root.oid);
              const badge = props.badges.get(artboard.id);
              const loader = props.frameLoaders?.get(artboard.id) ?? null;
              const isRenamed = props.renaming === artboard.id;
              // Too small to read at this zoom: the outline still shows where it is.
              const labeled = isRenamed || screen.width >= 28;
              return (
                <Fragment key={artboard.id}>
                  <ArtboardLabel
                    artboard={artboard.id}
                    number={artboards.length > 1 ? index + 1 : undefined}
                    name={artboard.tree.name ?? "Artboard"}
                    selected={selected}
                    loader={loader}
                    isNew={badge?.kind === "new"}
                    size={rect}
                    width={screen.width}
                    people={props.people?.filter((person) => person.artboard === artboard.id)}
                    onRenamed={
                      isRenamed
                        ? (name) => {
                            props.setRenaming?.(null);
                            if (name && name !== artboard.tree.name) props.apply(artboard.id, [{ op: "attrs", oid: artboard.tree.root.oid, attrs: { name } }]);
                          }
                        : undefined
                    }
                    className={cn(!labeled && "invisible")}
                    style={{ left: screen.x, top: screen.y - LABEL_GAP, transform: "translateY(-100%)" }}
                  />
                  {badge?.kind === "designing" ? <div className="absolute border-[1.5px] border-design-mark" style={{ left: screen.x - 1, top: screen.y - 1, width: screen.width + 2, height: screen.height + 2 }} /> : null}
                </Fragment>
              );
            })}

            {hoverBox ? <div className="absolute border border-primary" style={boxStyle(hoverBox)} /> : null}

            {props.agents.map((mark, index) => (
              <AgentOutline key={`${mark.artboard}-${index}`} mark={mark} boxOf={(artboard, oid) => screenBox(artboard, oid)} rootOf={(artboard) => artboards.find((each) => each.id === artboard)?.tree.root.oid ?? null} />
            ))}

            {props.people?.map((person) => (
              <PersonOutline key={person.key} person={person} view={view} boxOf={(artboard, oid) => screenBox(artboard, oid)} />
            ))}

            {selectedBoxes.length > 1
              ? selectedBoxes.map((entry) => <div key={entry.oid} className={cn("absolute border-[1.5px] border-primary", HALO)} style={boxStyle(entry.box)} />)
              : null}
            {single && !editing ? (
              <div data-ring className={cn("absolute border-[1.5px] border-primary", HALO, ringGap > 0 && "rounded-[2px]")} style={boxStyle(grown(single, ringGap))}>
                {!readOnly
                  ? HANDLES.map((handle) => <ResizeHandle key={handle} handle={handle} />)
                  : null}
                {preview?.kind === "resize" ? (
                  <div className="absolute top-full left-1/2 mt-1.5 flex h-4 -translate-x-1/2 items-center rounded-[4px] bg-primary px-1.25 text-[10px] leading-3 font-medium whitespace-pre text-primary-foreground tabular-nums">
                    {Math.round(preview.box.width)} × {Math.round(preview.box.height)}
                  </div>
                ) : null}
              </div>
            ) : null}
            {editing ? (
              (() => {
                const box = screenBox(editing.artboard, editing.oid);
                return box ? <div className="absolute border border-primary" style={boxStyle(box)} /> : null;
              })()
            ) : null}

            {preview?.kind === "reorder" ? (
              <div
                className="absolute bg-primary"
                style={boxStyle(
                  (() => {
                    const screen = rectToScreen(view, offsetBy(preview.line, controller.places.get(preview.artboard)));
                    return screen.width === 0 ? { ...screen, x: screen.x - 1, width: 2 } : { ...screen, y: screen.y - 1, height: 2 };
                  })(),
                )}
              />
            ) : null}
            {preview?.kind === "draw" ? <div className="absolute border border-primary bg-primary/5" style={boxStyle(rectToScreen(view, preview.rect))} /> : null}
          </div>
        </div>
      </CanvasMenu>
      {props.atPicked?.(picked)}
    </>
  );
}

/** Whether an event happened in this layer: only its path says so, a drawing is in a shadow root. */
function isPressIn(event: { composedPath(): EventTarget[] }, oid: string): boolean {
  return event.composedPath().some((item) => item instanceof Element && item.getAttribute("data-oid") === oid);
}

function offsetBy(rect: Rect, place: Point | undefined): Rect {
  return { ...rect, x: rect.x + (place?.x ?? 0), y: rect.y + (place?.y ?? 0) };
}

/** How far from what is picked its ring stands. */
const RING_GAP = 4;
/** An artboard can have the ring's own color. A light and a dark hairline on both its sides keep it in sight on any. */
const HALO =
  "shadow-[0_0_0_1px_rgb(255_255_255/0.35),inset_0_0_0_1px_rgb(255_255_255/0.35),0_0_3px_rgb(0_0_0/0.35),inset_0_0_3px_rgb(0_0_0/0.35)]";

function grown(rect: Rect, by: number): Rect {
  return { x: rect.x - by, y: rect.y - by, width: rect.width + 2 * by, height: rect.height + 2 * by };
}

function boxStyle(rect: Rect) {
  return { left: rect.x, top: rect.y, width: Math.max(0, rect.width), height: Math.max(0, rect.height) };
}

const HANDLE_CURSOR: Record<Handle, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
};

/** A corner is a small square, easier to hit than it looks. A side has nothing to show: it is a strip to grab, up to the thing's own edge. */
function ResizeHandle({ handle }: { handle: Handle }) {
  const corner = handle.length === 2;
  const style: React.CSSProperties = { cursor: HANDLE_CURSOR[handle] };
  if (corner) {
    // Its middle on the ring's line.
    const middle = -4.25;
    style.left = handle.includes("w") ? middle : undefined;
    style.right = handle.includes("e") ? middle : undefined;
    style.top = handle.includes("n") ? middle : undefined;
    style.bottom = handle.includes("s") ? middle : undefined;
    return (
      <div data-handle={handle} className="pointer-events-auto absolute z-10 size-[7px] rounded-[1.5px] border-[1.5px] border-primary bg-white after:absolute after:-inset-1" style={style} />
    );
  }
  if (handle === "n" || handle === "s") Object.assign(style, { left: 6, right: 6, height: 8, [handle === "n" ? "top" : "bottom"]: -4 });
  else Object.assign(style, { top: 6, bottom: 6, width: 8, [handle === "w" ? "left" : "right"]: -4 });
  return <div data-handle={handle} className="pointer-events-auto absolute" style={style} />;
}

/**
 * Someone else on the design (W143c): their selected layers outlined in their color with a 1px
 * white halo and their name on top (no handles), and their pointer with a name label.
 */
function PersonOutline({ person, view, boxOf }: { person: PersonMark; view: Viewport; boxOf: (artboard: string, oid: string) => Rect | null }) {
  const boxes = person.artboard ? person.oids.map((oid) => boxOf(person.artboard!, oid)).filter((box): box is Rect => box !== null) : [];
  const pointer = person.pointer ? toScreen(view, person.pointer) : null;
  return (
    <>
      {boxes.map((box, index) => (
        <div
          key={index}
          className="absolute border-[1.5px]"
          style={{ ...boxStyle(box), borderColor: person.color, boxShadow: "0 0 0 1px #FFFFFF, inset 0 0 0 1px #FFFFFF" }}
        >
          {index === 0 ? (
            <span
              className="absolute bottom-full -left-[1.5px] flex h-[18px] items-center rounded-t-[4px] px-1.5 text-xs leading-4 font-medium whitespace-nowrap text-white"
              style={{ backgroundColor: person.color }}
            >
              {person.name}
            </span>
          ) : null}
        </div>
      ))}
      {pointer ? (
        <div className="absolute" style={{ left: pointer.x, top: pointer.y }}>
          <svg width="14" height="17" viewBox="0 0 14 17" aria-hidden className="absolute top-0 left-0">
            <path d="M1 1 L1 14.5 L4.6 11.2 L7.3 16 L9.6 14.9 L7 10.2 L12 10.2 Z" fill={person.color} stroke="#FFFFFF" strokeWidth="1.2" strokeLinejoin="round" />
          </svg>
          <span
            className="absolute top-3.5 left-[11px] flex h-5 items-center rounded-md px-1.5 text-xs leading-4 font-medium whitespace-nowrap text-white"
            style={{ backgroundColor: person.color }}
          >
            {person.name}
          </span>
        </div>
      ) : null}
    </>
  );
}

/** An agent's outline and cursor (W106): the design mark's blue, on the layers it is setting. */
export function AgentOutline({
  mark,
  boxOf,
  rootOf,
}: {
  mark: AgentMark;
  boxOf: (artboard: string, oid: string) => Rect | null;
  rootOf: (artboard: string) => string | null;
}) {
  if (!mark.artboard) return null;
  const oids = mark.oids.length > 0 ? mark.oids : [rootOf(mark.artboard)].filter((oid): oid is string => oid !== null);
  const boxes = oids.map((oid) => boxOf(mark.artboard!, oid)).filter((box): box is Rect => box !== null);
  const last = boxes[boxes.length - 1];
  if (!last) return null;
  return (
    <>
      {boxes.map((box, index) => (
        <div key={index} className="absolute border-[1.5px] border-design-mark" style={boxStyle(box)} />
      ))}
      <div className="absolute flex items-start" style={{ left: last.x + last.width - 6, top: last.y + last.height - 6 }}>
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden className="shrink-0 fill-design-mark stroke-white" strokeWidth="1.5">
          <path d="M5.5 3.5L18.5 10.5L12.5 12L9.5 18.5L5.5 3.5Z" strokeLinejoin="round" />
        </svg>
        <span className="mt-3 -ml-1 flex h-4 items-center rounded-[4px] bg-design-mark px-1.25 text-[10px] leading-3 font-medium whitespace-nowrap text-white">{mark.name}</span>
      </div>
    </>
  );
}
