import type { ArtboardBox, CanvasArtboard } from "../extensions";
import { toScreen, type Point, type Rect, type Viewport } from "./geometry";

/*
 * The canvas's handle on what it drew: each artboard's host element (with the artboard in its
 * shadow root), the view, and the artboards' places. Measuring reads the drawn DOM, so what the
 * inspector, overlays and plug-ins see is what the person sees.
 */
export class CanvasController {
  readonly hosts = new Map<string, HTMLElement>();
  viewport: HTMLElement | null = null;
  view: Viewport = { x: 0, y: 0, zoom: 1 };
  /** Lets go of what is being dragged, as it was before (Escape). False when nothing is. */
  letGo: () => boolean = () => false;
  /** Each artboard's corner on the canvas (data-x, data-y). */
  places = new Map<string, Point>();
  #listeners = new Set<() => void>();

  register(id: string, host: HTMLElement | null): void {
    if (host) this.hosts.set(id, host);
    else this.hosts.delete(id);
  }

  /** Something was drawn again: overlays measure anew. */
  onRendered(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  rendered(): void {
    for (const listener of this.#listeners) listener();
  }

  root(artboard: string): HTMLElement | null {
    return this.hosts.get(artboard)?.shadowRoot?.querySelector<HTMLElement>("[data-artboard]") ?? null;
  }

  element(artboard: string, oid: string): Element | null {
    const shadow = this.hosts.get(artboard)?.shadowRoot;
    if (!shadow) return null;
    return shadow.querySelector(`[data-oid="${CSS.escape(oid)}"]`);
  }

  /** The artboard's drawn size, unscaled. */
  size(artboard: string): { width: number; height: number } | null {
    const root = this.root(artboard);
    if (!root) return null;
    return { width: root.offsetWidth, height: root.offsetHeight };
  }

  /** The artboard's rectangle on the canvas. */
  rect(artboard: string): Rect | null {
    const place = this.places.get(artboard);
    const size = this.size(artboard);
    if (!place || !size) return null;
    return { x: place.x, y: place.y, ...size };
  }

  /** The same, also for an artboard that isn't drawn (the HTML view): then it is as its HTML says. */
  rectOf({ id, tree }: Pick<CanvasArtboard, "id" | "tree">): Rect {
    const drawn = this.size(id);
    const width = tree.width ?? drawn?.width ?? 1080;
    return { x: tree.x, y: tree.y, width, height: tree.height ?? drawn?.height ?? width };
  }

  /** An element's box in its artboard's pixels. */
  measure(artboard: string, oid: string): ArtboardBox | null {
    const root = this.root(artboard);
    if (!root) return null;
    if (root.getAttribute("data-oid") === oid) return { x: 0, y: 0, width: root.offsetWidth, height: root.offsetHeight };
    const element = this.element(artboard, oid);
    if (!element) return null;
    const box = element.getBoundingClientRect();
    const base = root.getBoundingClientRect();
    const zoom = this.view.zoom || 1;
    return { x: (box.left - base.left) / zoom, y: (box.top - base.top) / zoom, width: box.width / zoom, height: box.height / zoom };
  }

  /** An element's box on the canvas. */
  canvasBox(artboard: string, oid: string): Rect | null {
    const place = this.places.get(artboard);
    const box = this.measure(artboard, oid);
    if (!place || !box) return null;
    return { x: place.x + box.x, y: place.y + box.y, width: box.width, height: box.height };
  }

  /** A point in an artboard's pixels, in the viewport's pixels. */
  toViewport(artboard: string, x: number, y: number): Point {
    const place = this.places.get(artboard) ?? { x: 0, y: 0 };
    return toScreen(this.view, { x: place.x + x, y: place.y + y });
  }

  /** The viewport's size. */
  viewportSize(): { width: number; height: number } {
    return { width: this.viewport?.clientWidth ?? 0, height: this.viewport?.clientHeight ?? 0 };
  }

  /** A pointer event's place in the viewport. */
  local(event: { clientX: number; clientY: number }): Point {
    const box = this.viewport?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  }

  /** Whether the element is laid out with `position: static` (it doesn't place absolute children). */
  isStatic(artboard: string, oid: string): boolean {
    const element = this.element(artboard, oid);
    if (!element) return true;
    return getComputedStyle(element).position === "static";
  }

  /** The flex axis of a laid-out parent, for reordering its children. */
  axisOf(artboard: string, oid: string): "x" | "y" {
    const element = this.element(artboard, oid);
    if (!element) return "y";
    const style = getComputedStyle(element);
    if (style.display.includes("flex")) return style.flexDirection.startsWith("row") ? "x" : "y";
    if (style.display.includes("grid")) return style.gridAutoFlow.startsWith("column") ? "x" : "y";
    return "y";
  }
}
