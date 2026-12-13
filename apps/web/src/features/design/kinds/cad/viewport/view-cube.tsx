import type { Vec3 } from "../lib/geometry";
import type { ViewPreset } from "../lib/view-presets";

/*
 * The view cube, top right of the canvas: a small cube turned with the camera, a face for each
 * preset. Clicking a face looks from it. Drawn with CSS 3D (no perspective, like the camera), so
 * its labels are crisp Inter at any turn.
 */

const SIZE = 52;

type Face = { preset: ViewPreset; label: string; normal: Vec3; up: Vec3 };

const FACES: Face[] = [
  { preset: "top", label: "Top", normal: [0, 0, 1], up: [0, 1, 0] },
  { preset: "bottom", label: "Bottom", normal: [0, 0, -1], up: [0, -1, 0] },
  { preset: "front", label: "Front", normal: [0, -1, 0], up: [0, 0, 1] },
  { preset: "back", label: "Back", normal: [0, 1, 0], up: [0, 0, 1] },
  { preset: "right", label: "Right", normal: [1, 0, 0], up: [0, 0, 1] },
  { preset: "left", label: "Left", normal: [-1, 0, 0], up: [0, 0, 1] },
];

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** A face's place on the cube in world axes: its x along the face's right, its y down the face, out along its normal. */
function faceMatrix(face: Face): string {
  const right = cross(face.up, face.normal);
  const down: Vec3 = [-face.up[0], -face.up[1], -face.up[2]];
  const n = face.normal;
  const h = SIZE / 2;
  return `matrix3d(${right.join(",")},0,${down.join(",")},0,${n.join(",")},0,${n[0] * h},${n[1] * h},${n[2] * h},1)`;
}

/** World axes to the screen's (CSS: x right, y down, z toward the viewer). */
export function cubeMatrix(basis: { right: Vec3; up: Vec3; toward: Vec3 }): string {
  const { right: r, up: u, toward: t } = basis;
  return `matrix3d(${r[0]},${-u[0]},${t[0]},0,${r[1]},${-u[1]},${t[1]},0,${r[2]},${-u[2]},${t[2]},0,0,0,0,1)`;
}

export function ViewCube({ basis, onPick }: { basis: { right: Vec3; up: Vec3; toward: Vec3 }; onPick(preset: ViewPreset): void }) {
  return (
    <div className="pointer-events-none relative flex size-[80px] items-center justify-center" aria-label="View cube" role="group">
      <div className="relative" style={{ width: SIZE, height: SIZE, transformStyle: "preserve-3d", transform: cubeMatrix(basis) }}>
        {FACES.map((face) => (
          <button
            key={face.preset}
            type="button"
            aria-label={`Look from the ${face.label.toLowerCase()}`}
            onClick={() => onPick(face.preset)}
            className="pointer-events-auto absolute inset-0 flex items-center justify-center border border-border-focus/50 bg-background/95 text-[10px] leading-none font-medium text-muted-foreground transition-colors outline-none select-none [backface-visibility:hidden] hover:bg-tint hover:text-tint-foreground focus-visible:bg-tint dark:bg-sidebar/95 dark:hover:bg-tint dark:hover:text-foreground"
            style={{ transform: faceMatrix(face) }}
          >
            {face.label}
          </button>
        ))}
      </div>
    </div>
  );
}
