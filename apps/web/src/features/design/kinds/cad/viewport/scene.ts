import type { CadPart } from "@otterflo/cad";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { blendOffsets } from "../lib/exploded";
import { boxCenter, boxCorners, boxDiagonal, boxSize, meshBox, offsetBox, unionBox, type Box, type Vec3 } from "../lib/geometry";
import { fitView, presetDirection, presetOf, type ViewPreset } from "../lib/view-presets";

/*
 * The Model view's 3D canvas: the parts as shaded solids with their feature edges, on a grid on
 * the build plate, through an orthographic camera (Z up, millimeters) that orbits, pans and zooms.
 * It draws only when something changes. The view's React side tells it what to show; overlays
 * (dimensions, the view cube, the triad, Measure) read the camera after each frame.
 */

export type DisplayMode = "shaded-edges" | "shaded" | "wireframe";
export type SectionAxis = "x" | "y" | "z";
export type Section = { axis: SectionAxis; position: number } | null;

/** Colors from the theme, as CSS colors. */
export type ScenePalette = { edge: string; select: string; grid: string; gridMajor: string };

export type Pick = { part: string; point: Vec3 };

type PartView = {
  name: string;
  box: Box | null;
  group: THREE.Group;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  cap: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  edges: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  outline: LineSegments2;
  source: THREE.BufferGeometry;
  color: THREE.Color;
};

/** Feature edges: where faces meet at more than this many degrees. Curved faces stay smooth below it. */
const EDGE_ANGLE = 24;
const CREASE_ANGLE = (32 * Math.PI) / 180;
const MOVE_MS = 260;

const easeOut = (t: number) => 1 - (1 - t) ** 3;
const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

const scratch = { vector: new THREE.Vector3(), ndc: new THREE.Vector2() };

/** Any CSS color (hex, rgb, oklch…) as a three.js color, read back from a 1×1 canvas. */
function cssColor(value: string, fallback: string): THREE.Color {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return new THREE.Color(fallback);
  context.fillStyle = fallback;
  context.fillStyle = value || fallback;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return new THREE.Color().setRGB(r! / 255, g! / 255, b! / 255, THREE.SRGBColorSpace);
}

/** A round step for the grid: 1, 2 or 5 times a power of ten. */
function niceStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-6)));
  const scaled = raw / power;
  return (scaled < 1.5 ? 1 : scaled < 3.5 ? 2 : scaled < 7.5 ? 5 : 10) * power;
}

export class CadScene {
  readonly camera: THREE.OrthographicCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly controls: OrbitControls;
  private readonly root = new THREE.Group();
  private readonly grid = new THREE.Group();
  private readonly plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  private readonly raycaster = new THREE.Raycaster();
  private parts: PartView[] = [];
  private width = 1;
  private height = 1;
  private frameRequest = 0;
  private animations = new Set<(now: number) => boolean>();
  private listeners = new Set<() => void>();
  private viewListeners = new Set<(preset: ViewPreset | null) => void>();
  private palette = { edge: new THREE.Color("#20242c"), select: new THREE.Color("#1559e8"), grid: new THREE.Color("#e5e6eb"), gridMajor: new THREE.Color("#c9ccd4") };
  private display: DisplayMode = "shaded-edges";
  private section: Section = null;
  private selected = new Set<string>();
  private hidden = new Set<string>();
  private offsets: Record<string, Vec3> = {};
  private gridKey = "";
  private disposed = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.localClippingEnabled = true;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 20000);
    // Z is up everywhere; the controls read the camera's up when they're made.
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(1000, -1000, 1000);
    this.camera.zoom = 4;

    this.scene.add(this.camera);
    const sky = new THREE.HemisphereLight(0xffffff, 0x9ea4ae, 1.25);
    sky.position.set(0, 0, 1);
    this.scene.add(sky);
    // A key light and a fill that ride with the camera, so every side reads as you orbit.
    const key = new THREE.DirectionalLight(0xffffff, 1.7);
    key.position.set(-0.6, 1, 1.2);
    key.target.position.set(0, 0, -1);
    const fill = new THREE.DirectionalLight(0xffffff, 0.55);
    fill.position.set(1.2, -0.4, 0.6);
    fill.target.position.set(0, 0, -1);
    this.camera.add(key, key.target, fill, fill.target);

    this.scene.add(this.grid, this.root);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = false;
    this.controls.zoomToCursor = true;
    this.controls.screenSpacePanning = true;
    this.controls.rotateSpeed = 0.9;
    this.controls.update();
    this.controls.addEventListener("change", () => this.requestRender());
    this.controls.addEventListener("end", () => {
      for (const listener of this.viewListeners) listener(presetOf(this.direction()));
    });
  }

  // ── What to show ─────────────────────────────────────────────────────────────────────────────

  /** Replaces the parts. The first model fits the view; later ones keep the camera where it is. */
  setParts(parts: readonly CadPart[], options: { fit?: boolean } = {}): void {
    for (const part of this.parts) this.disposePart(part);
    this.parts = [];
    for (const part of parts) {
      const view = this.makePart(part);
      if (view) this.parts.push(view);
    }
    this.applyAll();
    this.updateGrid();
    // No model, no plate: an empty canvas stays quiet behind its message.
    this.grid.visible = this.parts.length > 0;
    if (options.fit) this.fit(undefined, false);
    this.requestRender();
  }

  setDisplay(mode: DisplayMode): void {
    if (this.display === mode) return;
    this.display = mode;
    this.applyAll();
    this.requestRender();
  }

  setSelection(names: Iterable<string>): void {
    this.selected = new Set(names);
    this.applyAll();
    this.requestRender();
  }

  setHidden(names: Iterable<string>): void {
    this.hidden = new Set(names);
    this.applyAll();
    this.requestRender();
  }

  setSection(section: Section): void {
    const had = this.section !== null;
    this.section = section;
    if (section) {
      // Keep the side toward the isometric camera: x ≤ p, y ≥ p, z ≤ p.
      const normal = section.axis === "x" ? [-1, 0, 0] : section.axis === "y" ? [0, 1, 0] : [0, 0, -1];
      this.plane.normal.set(normal[0]!, normal[1]!, normal[2]!);
      this.plane.constant = section.axis === "y" ? -section.position : section.position;
    }
    if (had !== (section !== null)) this.applyAll(true);
    this.requestRender();
  }

  setPalette(palette: ScenePalette): void {
    this.palette = {
      edge: cssColor(palette.edge, "#20242c"),
      select: cssColor(palette.select, "#1559e8"),
      grid: cssColor(palette.grid, "#e5e6eb"),
      gridMajor: cssColor(palette.gridMajor, "#c9ccd4"),
    };
    this.gridKey = "";
    this.updateGrid();
    this.applyAll();
    this.requestRender();
  }

  /** Moves parts by these offsets (exploded view), smoothly unless reduced motion is on. */
  setOffsets(offsets: Record<string, Vec3>, animate = true): void {
    const from = { ...this.offsets };
    const to = offsets;
    if (!animate || prefersReducedMotion()) {
      this.offsets = { ...to };
      this.applyOffsets();
      this.keepInView();
      this.requestRender();
      return;
    }
    const start = performance.now();
    this.animate((now) => {
      const t = Math.min(1, (now - start) / MOVE_MS);
      this.offsets = blendOffsets(from, to, easeOut(t));
      this.applyOffsets();
      if (t >= 1) this.keepInView();
      return t < 1;
    });
  }

  /** Fits again when parts moved off the canvas (an exploded lid), and leaves the view alone otherwise. */
  private keepInView(): void {
    const box = this.visibleBox();
    if (!box) return;
    // Clear of the top row: parts under the selects and Fit count as off the canvas.
    const top = 52;
    for (const corner of boxCorners(box)) {
      const { x, y } = this.project(corner);
      if (x < 0 || x > this.width || y < top || y > this.height) {
        this.fit();
        return;
      }
    }
  }

  // ── Camera ───────────────────────────────────────────────────────────────────────────────────

  /** From the target toward the camera. */
  direction(): Vec3 {
    const d = scratch.vector.copy(this.camera.position).sub(this.controls.target).normalize();
    return [d.x, d.y, d.z];
  }

  onViewChange(listener: (preset: ViewPreset | null) => void): () => void {
    this.viewListeners.add(listener);
    return () => this.viewListeners.delete(listener);
  }

  /** Looks from a preset, fitting what's shown. */
  setView(preset: ViewPreset, animate = true): void {
    const direction = presetDirection(preset);
    const box = this.visibleBox();
    const fit = box ? fitView(box, direction, this.width, this.height, this.padding()) : { zoom: this.camera.zoom, center: [0, 0, 0] as Vec3 };
    this.moveCamera(direction, fit.center, fit.zoom, animate);
  }

  /** Fits a box (what's shown by default) without turning. */
  fit(box?: Box | null, animate = true, padding = this.padding()): void {
    const target = box ?? this.visibleBox();
    if (!target) return;
    const direction = this.direction();
    const fit = fitView(target, direction, this.width, this.height, padding);
    this.moveCamera(direction, fit.center, fit.zoom, animate);
  }

  /** Room around a fitted model: clear of the top row, the view cube and the dimension lines. */
  private padding(): number {
    return Math.max(64, Math.min(this.width, this.height) * 0.14);
  }

  /** The box around shown parts, where they are now (exploded included). */
  visibleBox(names?: readonly string[]): Box | null {
    const list = this.parts.filter((part) => !this.hidden.has(part.name) && (!names || names.includes(part.name)));
    return unionBox(list.map((part) => (part.box ? offsetBox(part.box, this.offsets[part.name]) : null)));
  }

  /** Every part's own box, without offsets. */
  partBoxes(): { name: string; box: Box | null }[] {
    return this.parts.map((part) => ({ name: part.name, box: part.box }));
  }

  offsetOf(name: string): Vec3 {
    return this.offsets[name] ?? [0, 0, 0];
  }

  private moveCamera(direction: Vec3, center: Vec3, zoom: number, animate: boolean): void {
    const span = Math.max(2000, (this.visibleBox() ? boxDiagonal(this.visibleBox()!) : 100) * 6);
    const fromTarget = this.controls.target.clone();
    const fromDirection = new THREE.Vector3(...this.direction());
    const toDirection = new THREE.Vector3(...direction).normalize();
    const toTarget = new THREE.Vector3(...center);
    const fromZoom = this.camera.zoom;
    this.camera.near = 0.1;
    this.camera.far = span * 2;
    const place = (t: number) => {
      const d = slerpDirection(fromDirection, toDirection, t);
      this.controls.target.lerpVectors(fromTarget, toTarget, t);
      this.camera.position.copy(this.controls.target).addScaledVector(d, span);
      this.camera.zoom = Math.exp(Math.log(fromZoom) + (Math.log(zoom) - Math.log(fromZoom)) * t);
      this.camera.updateProjectionMatrix();
      this.camera.lookAt(this.controls.target);
      this.controls.update();
    };
    if (!animate || prefersReducedMotion()) {
      place(1);
      this.requestRender();
      for (const listener of this.viewListeners) listener(presetOf(direction));
      return;
    }
    const start = performance.now();
    this.animate((now) => {
      const t = Math.min(1, (now - start) / MOVE_MS);
      place(easeOut(t));
      if (t >= 1) for (const listener of this.viewListeners) listener(presetOf(direction));
      return t < 1;
    });
  }

  // ── Picking and projecting ───────────────────────────────────────────────────────────────────

  /** The part and the point under a spot on the canvas, past the section cut. Snaps to a corner within 8px when `snap`. */
  pick(clientX: number, clientY: number, snap = false): Pick | null {
    const rect = this.canvas.getBoundingClientRect();
    scratch.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(scratch.ndc, this.camera);
    const meshes = this.parts.filter((part) => !this.hidden.has(part.name)).map((part) => part.mesh);
    const hits = this.raycaster.intersectObjects(meshes, false);
    for (const hit of hits) {
      if (this.section && this.plane.distanceToPoint(hit.point) < 0) continue;
      const part = this.parts.find((candidate) => candidate.mesh === hit.object);
      if (!part) continue;
      let point: Vec3 = [hit.point.x, hit.point.y, hit.point.z];
      if (snap && hit.face) {
        const position = part.mesh.geometry.getAttribute("position");
        let best = 8;
        for (const index of [hit.face.a, hit.face.b, hit.face.c]) {
          const corner = new THREE.Vector3().fromBufferAttribute(position, index);
          part.mesh.localToWorld(corner);
          const screen = this.project([corner.x, corner.y, corner.z]);
          const gap = Math.hypot(screen.x - (clientX - rect.left), screen.y - (clientY - rect.top));
          if (gap < best) {
            best = gap;
            point = [corner.x, corner.y, corner.z];
          }
        }
      }
      return { part: part.name, point };
    }
    return null;
  }

  /** A point in millimeters to CSS pixels from the canvas's top left. */
  project(point: Vec3): { x: number; y: number } {
    const v = scratch.vector.set(point[0], point[1], point[2]).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height };
  }

  /** World to camera rotation, as rows: the screen's right, up and toward the viewer. */
  viewBasis(): { right: Vec3; up: Vec3; toward: Vec3 } {
    const e = this.camera.matrixWorld.elements;
    return { right: [e[0]!, e[1]!, e[2]!], up: [e[4]!, e[5]!, e[6]!], toward: [e[8]!, e[9]!, e[10]!] };
  }

  /** Pixels per millimeter. */
  zoom(): number {
    return this.camera.zoom;
  }

  size(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  /** Called after every frame drawn, for overlays that follow the camera. */
  onFrame(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setSize(this.width, this.height, false);
    this.camera.left = -this.width / 2;
    this.camera.right = this.width / 2;
    this.camera.top = this.height / 2;
    this.camera.bottom = -this.height / 2;
    this.camera.updateProjectionMatrix();
    for (const part of this.parts) part.outline.material.resolution.set(this.width, this.height);
    this.requestRender();
  }

  requestRender(): void {
    if (this.frameRequest || this.disposed) return;
    this.frameRequest = requestAnimationFrame((now) => {
      this.frameRequest = 0;
      let again = false;
      for (const step of [...this.animations]) {
        if (!step(now)) this.animations.delete(step);
        else again = true;
      }
      this.renderer.render(this.scene, this.camera);
      for (const listener of this.listeners) listener();
      if (again) this.requestRender();
    });
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameRequest);
    this.controls.dispose();
    for (const part of this.parts) this.disposePart(part);
    this.clearGrid();
    this.renderer.dispose();
    this.listeners.clear();
    this.viewListeners.clear();
  }

  // ── Inside ───────────────────────────────────────────────────────────────────────────────────

  private animate(step: (now: number) => boolean): void {
    this.animations.add(step);
    this.requestRender();
  }

  private makePart(part: CadPart): PartView | null {
    const { positions, indices } = part.mesh;
    if (!positions.length || !indices.length) return null;
    const source = new THREE.BufferGeometry();
    source.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    source.setIndex(new THREE.BufferAttribute(indices, 1));
    const shaded = toCreasedNormals(source, CREASE_ANGLE);
    const color = cssColor(part.color, "#8c9bb0");

    const mesh = new THREE.Mesh(
      shaded,
      new THREE.MeshStandardMaterial({ color, roughness: 0.66, metalness: 0.02, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
    );
    // The inside, seen only where a section cuts the part: flat and a step darker, so the cut reads as a face.
    const cap = new THREE.Mesh(shaded, new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(0.62), side: THREE.BackSide }));
    const edgeGeometry = new THREE.EdgesGeometry(source, EDGE_ANGLE);
    const edges = new THREE.LineSegments(edgeGeometry, new THREE.LineBasicMaterial({ color: this.palette.edge, transparent: true, opacity: 0.5 }));
    const outlineGeometry = new LineSegmentsGeometry().fromEdgesGeometry(edgeGeometry);
    const outline = new LineSegments2(outlineGeometry, new LineMaterial({ color: this.palette.select, linewidth: 2, worldUnits: false }));
    outline.material.resolution.set(this.width, this.height);
    outline.renderOrder = 2;
    const group = new THREE.Group();
    group.name = part.name;
    group.add(mesh, cap, edges, outline);
    this.root.add(group);
    return { name: part.name, box: meshBox(part.mesh), group, mesh, cap, edges, outline, source, color };
  }

  private disposePart(part: PartView): void {
    this.root.remove(part.group);
    part.source.dispose();
    part.mesh.geometry.dispose();
    part.mesh.material.dispose();
    part.cap.material.dispose();
    part.edges.geometry.dispose();
    part.edges.material.dispose();
    part.outline.geometry.dispose();
    part.outline.material.dispose();
  }

  private applyOffsets(): void {
    for (const part of this.parts) {
      const offset = this.offsets[part.name] ?? [0, 0, 0];
      part.group.position.set(offset[0], offset[1], offset[2]);
    }
  }

  private applyAll(clippingChanged = false): void {
    const planes = this.section ? [this.plane] : [];
    for (const part of this.parts) {
      part.group.visible = !this.hidden.has(part.name);
      const selected = this.selected.has(part.name);
      // Wireframe: the feature edges alone, the faces still there (invisible) for picking.
      const wireframe = this.display === "wireframe";
      part.mesh.material.visible = !wireframe;
      part.cap.visible = this.section !== null && !wireframe;
      part.edges.visible = this.display !== "shaded";
      part.edges.material.color.copy(this.palette.edge);
      part.edges.material.opacity = wireframe ? 0.85 : 0.5;
      part.outline.visible = selected;
      part.outline.material.color.copy(this.palette.select);
      const materials: THREE.Material[] = [part.mesh.material, part.cap.material, part.edges.material, part.outline.material];
      for (const material of materials) {
        const before = material.clippingPlanes?.length ?? 0;
        material.clippingPlanes = planes;
        if (clippingChanged || before !== planes.length) material.needsUpdate = true;
      }
    }
    this.applyOffsets();
  }

  private clearGrid(): void {
    for (const child of [...this.grid.children]) {
      this.grid.remove(child);
      const line = child as THREE.LineSegments;
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
  }

  /** A grid on the build plate (z = 0) a little bigger than the model, in round steps. */
  private updateGrid(): void {
    const box = unionBox(this.parts.map((part) => part.box)) ?? { min: [-50, -50, 0], max: [50, 50, 0] };
    const [sx, sy] = boxSize(box);
    const reach = Math.max(sx, sy, 20) * 1.8;
    const minor = niceStep(reach / 24);
    const major = minor * 5;
    const size = Math.ceil(reach / major) * major;
    const center = boxCenter(box);
    const cx = Math.round(center[0] / major) * major;
    const cy = Math.round(center[1] / major) * major;
    const key = `${size}:${minor}:${cx}:${cy}:${this.palette.grid.getHexString()}:${this.palette.gridMajor.getHexString()}`;
    if (key === this.gridKey) return;
    this.gridKey = key;
    this.clearGrid();
    const lines = (step: number, color: THREE.Color, opacity: number) => {
      const half = size / 2;
      const points: number[] = [];
      for (let v = -half; v <= half + 1e-6; v += step) {
        points.push(cx + v, cy - half, 0, cx + v, cy + half, 0, cx - half, cy + v, 0, cx + half, cy + v, 0);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
      const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
      const segments = new THREE.LineSegments(geometry, material);
      segments.renderOrder = -1;
      return segments;
    };
    this.grid.add(lines(minor, this.palette.grid, 0.9), lines(major, this.palette.gridMajor, 0.45));
  }
}

/** Turns one unit direction into another along the shorter arc. */
function slerpDirection(from: THREE.Vector3, to: THREE.Vector3, t: number): THREE.Vector3 {
  const cos = THREE.MathUtils.clamp(from.dot(to), -1, 1);
  if (cos > 0.9999) return from.clone().lerp(to, t).normalize();
  if (cos < -0.9999) {
    // Opposite: swing over the top.
    const mid = new THREE.Vector3(0, 0, 1).cross(from).lengthSq() > 1e-6 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    return t < 0.5 ? slerpDirection(from, mid, t * 2) : slerpDirection(mid, to, (t - 0.5) * 2);
  }
  const angle = Math.acos(cos);
  const a = Math.sin((1 - t) * angle) / Math.sin(angle);
  const b = Math.sin(t * angle) / Math.sin(angle);
  return from.clone().multiplyScalar(a).addScaledVector(to, b).normalize();
}
