import type { Vec3 } from "../lib/geometry";

/*
 * The axis triad, bottom left: X, Y and Z as the camera sees them, Z up, in the canvas's quiet
 * gray (as in the founder's mock), with each axis named at its tip.
 */

const AXES: { name: "X" | "Y" | "Z"; axis: Vec3 }[] = [
  { name: "X", axis: [1, 0, 0] },
  { name: "Y", axis: [0, 1, 0] },
  { name: "Z", axis: [0, 0, 1] },
];

const SIZE = 64;
const LENGTH = 22;

export function AxisTriad({ basis }: { basis: { right: Vec3; up: Vec3; toward: Vec3 } }) {
  const origin = { x: SIZE / 2, y: SIZE / 2 };
  const axes = AXES.map(({ name, axis }) => {
    const sx = basis.right[0] * axis[0] + basis.right[1] * axis[1] + basis.right[2] * axis[2];
    const sy = -(basis.up[0] * axis[0] + basis.up[1] * axis[1] + basis.up[2] * axis[2]);
    const depth = basis.toward[0] * axis[0] + basis.toward[1] * axis[1] + basis.toward[2] * axis[2];
    return { name, x: origin.x + sx * LENGTH, y: origin.y + sy * LENGTH, depth, short: Math.hypot(sx, sy) < 0.2 };
  });
  // Axes pointing away are drawn first, so the near ones sit on top.
  axes.sort((a, b) => a.depth - b.depth);
  return (
    <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} className="pointer-events-none text-muted-foreground" role="img" aria-label="Axes: Z up, millimeters">
      {axes.map((axis) => (
        <g key={axis.name}>
          <line x1={origin.x} y1={origin.y} x2={axis.x} y2={axis.y} stroke="currentColor" strokeWidth={1} strokeLinecap="round" opacity={axis.depth < -0.5 ? 0.45 : 0.9} />
          {axis.short ? null : (
            <text
              x={origin.x + (axis.x - origin.x) * 1.32}
              y={origin.y + (axis.y - origin.y) * 1.32}
              fill="currentColor"
              fontSize={10}
              fontWeight={500}
              textAnchor="middle"
              dominantBaseline="central"
            >
              {axis.name}
            </text>
          )}
        </g>
      ))}
      <circle cx={origin.x} cy={origin.y} r={1.75} fill="currentColor" />
    </svg>
  );
}
