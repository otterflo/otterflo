import type { DesignOp, ParsedArtboard, ParsedNode } from "@otterflo/design";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { cn } from "@otterflo/ui/lib/utils";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { BuildPhase } from "../activity/build-state";
import type { FrameLoaderPhase } from "../activity/frame-loaders";
import type { ArtboardOverlay, CanvasClick, DesignApi, DesignSelection, DesignTool } from "../extensions";
import { elementChildren, isAbsolute } from "../layers/layer-tree";
import { ArtboardHost, type TextEditing } from "./artboard-host";
import type { CanvasController } from "./canvas-controller";
import { HANDLES, moveOps, reorderIndex, reorderOps, resizeOps, type DragSubject, type FlowSibling, type Handle } from "./drag-ops";
import { rectFromPoints, rectToScreen, toCanvas, toScreen, wheelView, type Point, type Rect, type Viewport } from "./geometry";
import { deeperTarget, pickTarget } from "./hit-test";
import { drawnRect, frameHtml, insertOps, textHtml } from "./insert";

/*
 * The canvas (W105, W106): artboards on an endless surface, zoomed and panned; their labels with
 * sizes; hover and selection outlines; handles to resize with a size label; dragging to move
 * (artboards and absolute layers) or reorder (layers in the flow); the drawing tools; double-click
 * into frames and text. Agents' cursors and outlines draw on top, in the agent blue. While an agent writes
 * an artboard, the halftone sea moves beside its name (the frame loader), then lies flat and
 * fades; the layers it writes build in as a dot screen (activity/build-state.ts).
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
      select: DesignSelection | null;
    }
  | {
      kind: "resize";
      start: Point;
      artboard: string;
      handle: Handle;
      subject: DragSubject;
      moved: boolean;
      /** The style it is drawn with, for a drag that ends where it began. */
      drawn: string;
    }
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
  /** Bumped when something outside the canvas changes what is drawn (fonts loading). */
  layoutKey: number;
  onPointerDownCapture?: () => void;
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
  /** What the last press was on, and where. A double click can't tell: by then the canvas holds the pointer and is its target. */
  const pressed = useRef<{ artboard: string; chain: string[]; at: Point } | null>(null);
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

  /** Before anything on the canvas keeps a press for itself, as a comment's pin does: that one is on nothing of the design. */
  function onPressStart(event: ReactPointerEvent<HTMLDivElement>) {
    const last = pressed.current;
    const at = controller.local(event);
    // Once a small layer is selected its edges cover it, and the second press of a double click on it is on them.
    const again = last && (event.target as HTMLElement).closest?.("[data-handle]") && Math.hypot(at.x - last.at.x, at.y - last.at.y) < 8;
    if (!again) pressed.current = null;
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    // A press in the text being edited is the text's own: it moves the cursor.
    if (editing && isPressIn(event.nativeEvent, editing.oid)) return;
    // Anywhere else it ends the edit.
    props.onPointerDownCapture?.();
    if (editing) return;
    const point = controller.local(event);
    const canvasPoint = toCanvas(view, point);
    if (event.button === 1 || (event.button === 0 && props.panning)) {
      gesture.current = { kind: "pan", start: point, view };
      capture(event.pointerId);
      event.preventDefault();
      return;
    }
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;

    const handle = target.closest?.("[data-handle]")?.getAttribute("data-handle") as Handle | null | undefined;
    if (handle && selection.artboard && selection.oids.length === 1 && !readOnly) {
      const subject = subjectFor(selection.artboard, selection.oids[0]!);
      if (subject) {
        const element = subject.artboard ? controller.root(selection.artboard) : controller.element(selection.artboard, subject.oid);
        gesture.current = { kind: "resize", start: point, artboard: selection.artboard, handle, subject, moved: false, drawn: element?.getAttribute("style") ?? "" };
        capture(event.pointerId);
        event.preventDefault();
      }
      return;
    }

    const label = target.closest?.("[data-label-artboard]")?.getAttribute("data-label-artboard");
    const labelRoot = label ? artboards.find((artboard) => artboard.id === label)?.tree.root.oid : undefined;
    const hit = label && labelRoot ? { artboard: label, chain: [labelRoot] } : hitAt(event.nativeEvent);
    pressed.current = hit && { ...hit, at: point };

    if (tool === "comment") {
      if (!hit) return;
      const oid = hit.chain[hit.chain.length - 1] ?? null;
      const box = oid ? controller.measure(hit.artboard, oid) : null;
      const place = controller.places.get(hit.artboard) ?? { x: 0, y: 0 };
      const local = { x: canvasPoint.x - place.x - (box?.x ?? 0), y: canvasPoint.y - place.y - (box?.y ?? 0) };
      const root = hit.chain[0] === oid;
      for (const click of props.canvasClicks) {
        if (click.tool === "comment") click.onClick(props.api, { artboard: hit.artboard, oid: root ? null : oid, x: Math.round(local.x), y: Math.round(local.y) });
      }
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
    gesture.current = {
      kind: "press",
      start: point,
      artboard: hit.artboard,
      oid: picked,
      subject,
      moved: false,
      flow: subject.artboard || subject.absolute ? null : flowOf(hit.artboard, picked),
      select: null,
    };
    capture(event.pointerId);
  }

  /**
   * The keyboard stays where the press put it. Left to itself, the browser would hand it to a button that is
   * only drawn, and take it from the field that a new comment has just opened.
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
      const oid = hit ? pickTarget(hit.chain, selection.artboard === hit.artboard ? selection.oids : [], parentOf(hit.artboard), event.metaKey || event.ctrlKey) : null;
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
          if (element) element.style.translate = `${Math.round(dx)}px ${Math.round(dy)}px`;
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
            const styles = ops[0]?.op === "styles" ? ops[0].styles : {};
            for (const [property, value] of Object.entries(styles)) if (value !== null) element.style.setProperty(property, value);
          }
        } else {
          const root = controller.root(current.artboard);
          if (root) {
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
    try {
      if (viewportRef.current?.hasPointerCapture(event.pointerId)) viewportRef.current.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer is gone already.
    }
    if (!current) return;
    const point = controller.local(event);
    const dx = (point.x - current.start.x) / view.zoom;
    const dy = (point.y - current.start.y) / view.zoom;
    setPreview(null);
    switch (current.kind) {
      case "press": {
        if (!current.moved || readOnly) return;
        let ops: DesignOp[] = [];
        if (current.subject.artboard || current.subject.absolute) {
          const element = current.subject.absolute ? (controller.element(current.artboard, current.oid) as HTMLElement | SVGElement | null) : null;
          if (element) element.style.translate = "";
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
        // Nothing to save: draw it as it was.
        else {
          const element = current.subject.artboard ? controller.root(current.artboard) : (controller.element(current.artboard, current.subject.oid) as HTMLElement | null);
          element?.setAttribute("style", current.drawn);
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

  function onDoubleClick() {
    const hit = pressed.current;
    if (tool !== "move" || editing || !hit) return;
    const current = selection.artboard === hit.artboard ? selection.oids : [];
    const target = deeperTarget(hit.chain, current, parentOf(hit.artboard));
    if (!target) return;
    const node = indexes.get(hit.artboard)?.get(target)?.node;
    select({ artboard: hit.artboard, oids: [target] });
    if (node?.kind === "text" && !readOnly && (current.includes(target) || hit.chain[hit.chain.length - 1] === target)) {
      setEditing({ artboard: hit.artboard, oid: target });
    }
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
  const sizeLabel = preview?.kind === "resize" ? preview.box : single && selection.artboard ? controller.measure(selection.artboard, selectedBoxes[0]!.oid) : null;
  const hoverBox = hover && !(selection.artboard === hover.artboard && selection.oids.includes(hover.oid)) ? screenBox(hover.artboard, hover.oid) : null;

  const cursor = props.panning ? (gesture.current?.kind === "pan" ? "grabbing" : "grab") : tool === "text" ? "text" : tool === "frame" || tool === "rectangle" || tool === "comment" ? "crosshair" : "default";

  return (
    <div
      ref={viewportRef}
      role="application"
      aria-label="Canvas"
      className="relative min-h-0 min-w-0 flex-1 touch-none overflow-hidden bg-muted select-none dark:bg-sidebar"
      style={{ cursor }}
      onPointerDownCapture={onPressStart}
      onPointerDown={onPointerDown}
      onMouseDown={onMouseDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        setHover(null);
        props.onPointer?.(null, null);
      }}
      onDoubleClick={onDoubleClick}
      onContextMenu={(event) => event.preventDefault()}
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
        {artboards.map((artboard) => {
          const rect = controller.rect(artboard.id);
          if (!rect) return null;
          const moving = preview?.kind === "artboard" && preview.artboard === artboard.id ? preview : null;
          const screen = rectToScreen(view, { ...rect, x: rect.x + (moving?.dx ?? 0), y: rect.y + (moving?.dy ?? 0) });
          const selected = selection.artboard === artboard.id && selection.oids.includes(artboard.tree.root.oid);
          const badge = props.badges.get(artboard.id);
          const loader = props.frameLoaders?.get(artboard.id) ?? null;
          // Too small to read at this zoom: the outline still shows where it is.
          const labeled = screen.width >= 28;
          return (
            <Fragment key={artboard.id}>
              <ArtboardLabel
                artboard={artboard.id}
                name={artboard.tree.name ?? "Artboard"}
                selected={selected}
                loader={loader}
                isNew={badge?.kind === "new"}
                size={screen.width >= 140 ? rect : null}
                people={props.people?.filter((person) => person.artboard === artboard.id)}
                className={cn(!labeled && "invisible")}
                // Its bottom sits 4px over the artboard; it grows upward when the sea shows.
                style={{ left: screen.x, top: screen.y - 4, maxWidth: screen.width, transform: "translateY(-100%)" }}
              />
              {badge ? <div className="absolute border-[1.5px] border-agent" style={{ left: screen.x - 1, top: screen.y - 1, width: screen.width + 2, height: screen.height + 2 }} /> : null}
            </Fragment>
          );
        })}

        {hoverBox ? <div className="absolute border border-primary dark:border-link" style={boxStyle(hoverBox)} /> : null}

        {props.agents.map((mark, index) => (
          <AgentOutline key={`${mark.artboard}-${index}`} mark={mark} boxOf={(artboard, oid) => screenBox(artboard, oid)} rootOf={(artboard) => artboards.find((each) => each.id === artboard)?.tree.root.oid ?? null} />
        ))}

        {props.people?.map((person) => (
          <PersonOutline key={person.key} person={person} view={view} boxOf={(artboard, oid) => screenBox(artboard, oid)} />
        ))}

        {selectedBoxes.length > 1
          ? selectedBoxes.map((entry) => <div key={entry.oid} className="absolute border-[1.5px] border-primary dark:border-link" style={boxStyle(entry.box)} />)
          : null}
        {single && !editing ? (
          <div className="absolute border-[1.5px] border-primary dark:border-link" style={boxStyle(single)}>
            {!readOnly
              ? HANDLES.map((handle) => <ResizeHandle key={handle} handle={handle} />)
              : null}
            {sizeLabel ? (
              <div className="absolute top-full left-1/2 mt-1.5 flex h-4 -translate-x-1/2 items-center rounded-[4px] bg-primary px-1.25 text-[10px] leading-3 font-medium whitespace-pre text-white tabular-nums">
                {Math.round(sizeLabel.width)} × {Math.round(sizeLabel.height)}
              </div>
            ) : null}
          </div>
        ) : null}
        {editing ? (
          (() => {
            const box = screenBox(editing.artboard, editing.oid);
            return box ? <div className="absolute border border-primary dark:border-link" style={boxStyle(box)} /> : null;
          })()
        ) : null}

        {preview?.kind === "reorder" ? (
          <div
            className="absolute bg-primary dark:bg-link"
            style={boxStyle(
              (() => {
                const screen = rectToScreen(view, offsetBy(preview.line, controller.places.get(preview.artboard)));
                return screen.width === 0 ? { ...screen, x: screen.x - 1, width: 2 } : { ...screen, y: screen.y - 1, height: 2 };
              })(),
            )}
          />
        ) : null}
        {preview?.kind === "draw" ? <div className="absolute border border-primary bg-primary/5 dark:border-link" style={boxStyle(rectToScreen(view, preview.rect))} /> : null}
      </div>
    </div>
  );
}

/** Whether an event happened in this layer: only its path says so, a drawing is in a shadow root. */
function isPressIn(event: { composedPath(): EventTarget[] }, oid: string): boolean {
  return event.composedPath().some((item) => item instanceof Element && item.getAttribute("data-oid") === oid);
}

function offsetBy(rect: Rect, place: Point | undefined): Rect {
  return { ...rect, x: rect.x + (place?.x ?? 0), y: rect.y + (place?.y ?? 0) };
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

/** Corners show a square; edges are a strip to grab along the side. */
function ResizeHandle({ handle }: { handle: Handle }) {
  const corner = handle.length === 2;
  const style: React.CSSProperties = { cursor: HANDLE_CURSOR[handle] };
  if (corner) {
    style.left = handle.includes("w") ? -4.5 : undefined;
    style.right = handle.includes("e") ? -4.5 : undefined;
    style.top = handle.includes("n") ? -4.5 : undefined;
    style.bottom = handle.includes("s") ? -4.5 : undefined;
    return <div data-handle={handle} className="pointer-events-auto absolute z-10 size-1.5 box-content border-[1.5px] border-primary bg-white dark:border-link" style={style} />;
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

/** An agent's outline and cursor (W106): the agent blue, on the layers it is setting. */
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
        <div key={index} className="absolute border-[1.5px] border-agent" style={boxStyle(box)} />
      ))}
      <div className="absolute flex items-start" style={{ left: last.x + last.width - 6, top: last.y + last.height - 6 }}>
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden className="shrink-0 fill-agent stroke-white" strokeWidth="1.5">
          <path d="M5.5 3.5L18.5 10.5L12.5 12L9.5 18.5L5.5 3.5Z" strokeLinejoin="round" />
        </svg>
        <span className="mt-3 -ml-1 flex h-4 items-center rounded-[4px] bg-agent px-1.25 text-[10px] leading-3 font-medium whitespace-nowrap text-white">{mark.name}</span>
      </div>
    </>
  );
}

/**
 * An artboard's name over its corner, in the viewport's pixels so it is one size at any zoom:
 * the name, then the frame loader while an agent writes it (the halftone sea, moving, with
 * "Designing"; then flat and gray; then fading), else "New" for one an agent made, else its size.
 * `compact` is for a small cover (Files' preview of a design): the row-size sea, without its word.
 */
export function ArtboardLabel({
  compact = false,
  artboard,
  name,
  selected,
  loader,
  isNew = false,
  size,
  people,
  className,
  style,
}: {
  compact?: boolean;
  artboard: string;
  name: string;
  selected: boolean;
  loader: FrameLoaderPhase | null;
  isNew?: boolean;
  size: { width: number; height: number } | null;
  /** Whoever is on this artboard now (the live view): a face each, filled with their color. */
  people?: readonly Pick<PersonMark, "key" | "name" | "color">[];
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      data-label-artboard={artboard}
      className={cn("pointer-events-auto absolute flex min-h-4 cursor-default items-end gap-1.5 overflow-hidden text-2xs leading-4 whitespace-nowrap", className)}
      style={style}
    >
      <span className={cn("min-w-0 truncate font-medium", selected ? "text-primary dark:text-link" : "text-foreground")}>{name}</span>
      {people && people.length > 0 ? (
        <span className="flex shrink-0 items-center self-center" aria-label={people.map((person) => person.name).join(", ")} role="img">
          {people.slice(0, 3).map((person, index) => (
            <span
              key={person.key}
              aria-hidden
              className="flex size-3.5 items-center justify-center rounded-full border-[1.5px] border-muted text-[7px] leading-none font-semibold text-white dark:border-sidebar"
              style={{ backgroundColor: person.color, marginLeft: index === 0 ? 0 : -4 }}
            >
              {person.name.trim().charAt(0).toUpperCase()}
            </span>
          ))}
        </span>
      ) : null}
      {loader ? (
        <span
          data-frame-loader={loader}
          className={cn("flex shrink-0 items-end gap-1.5 transition-opacity duration-[600ms] motion-reduce:transition-none", loader === "fading" && "opacity-0")}
        >
          <HalftoneSea state={loader === "working" ? "working" : "done"} size={compact ? "row" : "frame"} />
          {loader === "working" && !compact ? <span className="font-medium text-tint-foreground">Designing</span> : null}
        </span>
      ) : isNew ? (
        <span className="shrink-0 font-medium text-agent-foreground">New</span>
      ) : size ? (
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {Math.round(size.width)}×{Math.round(size.height)}
        </span>
      ) : null}
    </div>
  );
}
