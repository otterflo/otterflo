import { cross, dot, normalize, sub, type Box, boxCorners, boxCenter, type Vec3 } from "./geometry";

/*
 * Where the camera looks from. Z is up and the front is -Y, so Front looks along +Y, Right along
 * -X and Top straight down with +Y up the screen. The camera's up stays +Z (orbiting needs it),
 * so Top and Bottom tilt a hair toward the front to keep the screen's up defined.
 */

export type ViewPreset = "isometric" | "front" | "top" | "right" | "back" | "bottom" | "left";

/** The presets the view select offers, in its order. Left is the view cube's only. */
export const VIEW_PRESETS: readonly { id: ViewPreset; label: string }[] = [
  { id: "isometric", label: "Isometric" },
  { id: "front", label: "Front" },
  { id: "top", label: "Top" },
  { id: "right", label: "Right" },
  { id: "back", label: "Back" },
  { id: "bottom", label: "Bottom" },
];

export const PRESET_LABELS: Record<ViewPreset, string> = {
  isometric: "Isometric",
  front: "Front",
  top: "Top",
  right: "Right",
  back: "Back",
  bottom: "Bottom",
  left: "Left",
};

const TILT = 1e-3;

/** From the target toward the camera, unit length. */
export function presetDirection(preset: ViewPreset): Vec3 {
  switch (preset) {
    case "isometric":
      return normalize([1, -1, 1]);
    case "front":
      return [0, -1, 0];
    case "back":
      return [0, 1, 0];
    case "right":
      return [1, 0, 0];
    case "left":
      return [-1, 0, 0];
    case "top":
      return normalize([0, -TILT, 1]);
    case "bottom":
      return normalize([0, -TILT, -1]);
  }
}

/** The screen's right and up in world space for a camera looking back along `direction` with +Z up. */
export function screenAxes(direction: Vec3): { right: Vec3; up: Vec3 } {
  const forward: Vec3 = [-direction[0], -direction[1], -direction[2]];
  let right = normalize(cross(forward, [0, 0, 1]));
  if (right[0] === 0 && right[1] === 0 && right[2] === 0) right = [1, 0, 0];
  const up = normalize(cross(right, forward));
  return { right, up };
}

/** The preset a direction is, within half a degree, or null for a view someone orbited to. */
export function presetOf(direction: Vec3): ViewPreset | null {
  const d = normalize(direction);
  for (const preset of Object.keys(PRESET_LABELS) as ViewPreset[]) {
    if (dot(d, presetDirection(preset)) > Math.cos((0.5 * Math.PI) / 180)) return preset;
  }
  return null;
}

/**
 * The zoom (pixels per millimeter) and center that fit a box on screen for an orthographic camera
 * looking back along `direction`, leaving `padding` pixels on every side.
 */
export function fitView(box: Box, direction: Vec3, width: number, height: number, padding = 48): { zoom: number; center: Vec3 } {
  const { right, up } = screenAxes(direction);
  const center = boxCenter(box);
  let halfX = 0;
  let halfY = 0;
  for (const corner of boxCorners(box)) {
    const rel = sub(corner, center);
    halfX = Math.max(halfX, Math.abs(dot(rel, right)));
    halfY = Math.max(halfY, Math.abs(dot(rel, up)));
  }
  const availableX = Math.max(width - padding * 2, 16) / 2;
  const availableY = Math.max(height - padding * 2, 16) / 2;
  const zoomX = halfX > 1e-6 ? availableX / halfX : Infinity;
  const zoomY = halfY > 1e-6 ? availableY / halfY : Infinity;
  let zoom = Math.min(zoomX, zoomY);
  if (!Number.isFinite(zoom)) zoom = 1;
  return { zoom, center };
}
