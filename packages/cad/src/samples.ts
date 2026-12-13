import type { ParamsFile } from "./types.js";

/*
 * Sample models for galleries, docs and tests, beside the starter: a shelf bracket (an L with a
 * gusset, holes and slots), a knob (a revolved profile with grips, a D-shaft and a thin skirt the
 * checks flag) and a model with a mistake (for the error state).
 */

export type Sample = { id: string; name: string; files: Record<string, string> };

const design = `${JSON.stringify({ kind: "cad", units: "mm" }, null, 2)}\n`;
const json = (params: ParamsFile) => `${JSON.stringify(params, null, 2)}\n`;

const BRACKET = `// Shelf bracket: an L with a gusset, two screw holes in the wall arm and two slots in the shelf arm.
export default function model({ cad, params }) {
  const { width, wallArm, shelfArm, thickness, hole, gusset } = params;
  const brace = Math.min(4, width / 6); // the gusset's thickness
  const holeX = Math.max(width / 4, brace / 2 + hole / 2 + 1.5); // holes and slots sit either side of it

  // An arm: a slab with its far corners rounded (two round ends hulled together).
  const round = (length) => Math.min(width / 2, length / 2 - 1);
  const rw = round(wallArm);
  const wallEnds = [-1, 1].map((s) => cad.cylinder({ radius: rw, height: thickness }).rotateX(-90).translate(s * (width / 2 - rw), 0, wallArm - rw));
  const wall = cad.hull(cad.box({ size: [width, thickness, 1], center: "x" }), wallEnds);
  const rs = round(shelfArm);
  const shelfEnds = [-1, 1].map((s) => cad.cylinder({ radius: rs, height: thickness }).translate(s * (width / 2 - rs), shelfArm - rs, 0));
  const shelf = cad.hull(cad.box({ size: [width, 1, thickness], center: "x" }), shelfEnds);
  let bracket = wall.add(shelf);

  if (gusset) {
    // A triangle in the corner, drawn on the XY plane, then turned into the YZ plane.
    const triangle = cad
      .polygon([[0, 0], [shelfArm * 0.6, 0], [0, wallArm * 0.6]])
      .translate(thickness - 0.01, thickness - 0.01)
      .extrude({ height: brace, center: true })
      .rotateX(90)
      .rotateZ(90);
    bracket = bracket.add(triangle);
  }

  const screw = cad.cylinder({ diameter: hole, height: thickness * 3, center: true }).rotateX(90);
  const holes = [-1, 1].map((s) => screw.translate(s * holeX, thickness / 2, wallArm * 0.5));
  const slot = cad.slot({ length: Math.min(12, shelfArm * 0.3), width: hole }).rotate(90).extrude({ height: thickness * 3, center: true });
  const slots = [-1, 1].map((s) => slot.translate(s * holeX, shelfArm * 0.62, 0));
  return bracket.subtract(holes, slots);
}
`;

const BRACKET_PARAMS: ParamsFile = {
  width: { value: 24, min: 20, max: 40, step: 1, unit: "mm", label: "Width" },
  wallArm: { value: 60, min: 30, max: 120, step: 1, unit: "mm", label: "Wall arm" },
  shelfArm: { value: 50, min: 30, max: 120, step: 1, unit: "mm", label: "Shelf arm" },
  thickness: { value: 4, min: 2, max: 8, step: 0.5, unit: "mm", label: "Thickness" },
  hole: { value: 4.5, min: 3, max: 5.5, step: 0.1, unit: "mm", label: "Screw hole" },
  gusset: { value: true, label: "Gusset" },
  minWall: { value: 1.2, min: 0.4, max: 3, step: 0.1, unit: "mm", label: "Thinnest printable wall" },
};

const KNOB = `// Knob: a revolved profile with grips around it, hollow underneath, on a D-shaped shaft.
export default function model({ cad, params }) {
  const { diameter, height, grips, shaft, flat, skirt } = params;
  const r = diameter / 2;

  // Half the knob's outline: x is the distance from the axis, y the height. revolve() spins it around Z.
  const profile = cad.polygon([[0, 0], [r, 0], [r, height - 2.5], [r - 2.5, height], [0, height]]);
  let knob = profile.revolve();

  // Grips: shallow round cuts around the side.
  const cut = cad.cylinder({ diameter: 3, height: height + 2 }).translate(r + 1.1, 0, -1);
  knob = knob.subtract(cut.polarPattern({ count: grips }));

  // Hollow underneath, leaving a skirt and a hub around the shaft.
  const hollow = cad
    .cylinder({ diameter: diameter - 2 * skirt, height: height * 0.6 })
    .subtract(cad.cylinder({ diameter: shaft + 4, height: height }));
  knob = knob.subtract(hollow.translate(0, 0, -0.01));

  // The shaft: round, or D-shaped with a flat.
  let bore = cad.circle({ diameter: shaft });
  if (flat) bore = bore.subtract(cad.rect({ size: [shaft, shaft] }).translate(0, shaft * 0.85));
  knob = knob.subtract(bore.extrude({ height: height * 0.75 }).translate(0, 0, -0.01));

  // A dimple on top that points the way the flat does.
  const dimple = cad.sphere({ diameter: 2.4 }).translate(0, r - 5, height);
  return [{ name: "Knob", solid: knob.subtract(dimple), color: "#D29A86" }];
}
`;

const KNOB_PARAMS: ParamsFile = {
  diameter: { value: 32, min: 16, max: 60, step: 1, unit: "mm", label: "Diameter" },
  height: { value: 18, min: 10, max: 40, step: 1, unit: "mm", label: "Height" },
  grips: { value: 18, options: [12, 18, 24, 30], label: "Grips" },
  shaft: { value: 6, min: 3, max: 10, step: 0.1, unit: "mm", label: "Shaft" },
  flat: { value: true, label: "D-shaped shaft" },
  skirt: { value: 1, min: 0.6, max: 4, step: 0.2, unit: "mm", label: "Skirt wall" },
  minWall: { value: 1.2, min: 0.4, max: 3, step: 0.1, unit: "mm", label: "Thinnest printable wall" },
};

const BROKEN = `// Mounting plate: a plate with a hole in each corner. It has a mistake on line 5.
export default function model({ cad, params }) {
  const { width, depth } = params;
  const plate = cad.box({ size: [width, depth, 3], radius: 4 });
  const hole = cad.cylinder({ diameter: 4, length: 10 });
  return plate.subtract(hole.gridPattern({ count: [2, 2], step: [width - 10, depth - 10], center: true }));
}
`;

const BROKEN_PARAMS: ParamsFile = {
  width: { value: 60, min: 30, max: 120, step: 1, unit: "mm", label: "Width" },
  depth: { value: 40, min: 20, max: 100, step: 1, unit: "mm", label: "Depth" },
};

export const SAMPLES: readonly Sample[] = [
  { id: "bracket", name: "Shelf bracket", files: { "design.json": design, "model.js": BRACKET, "params.json": json(BRACKET_PARAMS) } },
  { id: "knob", name: "Knob", files: { "design.json": design, "model.js": KNOB, "params.json": json(KNOB_PARAMS) } },
  { id: "broken", name: "Mounting plate", files: { "design.json": design, "model.js": BROKEN, "params.json": json(BROKEN_PARAMS) } },
];
