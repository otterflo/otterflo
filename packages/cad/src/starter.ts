import type { ParamsFile } from "./types.js";

/*
 * What a new CAD model starts with: an enclosure with a snug lid, corner screw bosses and vent
 * slots, driven by eight parameters. Its header teaches the API in a few lines, so the first
 * agent to open it learns by editing it.
 */

export const STARTER_PARAMS: ParamsFile = {
  width: { value: 86, min: 40, max: 200, step: 1, unit: "mm", label: "Length" },
  depth: { value: 54, min: 30, max: 160, step: 1, unit: "mm", label: "Width" },
  height: { value: 24, min: 12, max: 80, step: 1, unit: "mm", label: "Height" },
  wall: { value: 2, min: 1, max: 5, step: 0.2, unit: "mm", label: "Wall thickness" },
  cornerRadius: { value: 4, min: 0, max: 12, step: 0.5, unit: "mm", label: "Corner radius" },
  vents: { value: true, label: "Vent slots" },
  layout: { value: "assembled", options: ["assembled", "print"], label: "Layout" },
  minWall: { value: 1.2, min: 0.4, max: 3, step: 0.1, unit: "mm", label: "Thinnest printable wall" },
};

function modelSource(name: string): string {
  const title = name.trim().replace(/\s+/g, " ").replace(/\*\//g, "") || "Enclosure";
  return `// ${title}: a box with a snug lid, screw bosses and vent slots, made for printing.
//
// A model is a function: it gets { cad, params } and returns a solid or a list of parts
// [{ name, solid, color }]. Sizes are millimeters, Z is up, and solids sit on the build plate.
//   cad.box({ size: [x, y, z], radius })        cad.cylinder({ diameter, height })
//   cad.rect({ size: [w, h] }).extrude({ height })   a.add(b)  a.subtract(b)  a.translate(x, y, z)
//   solid.linearPattern({ count, step: [x, y, z], center: true })
// params.<name> is a value from params.json (the fields beside the model). Check your work with
// \`otterflo-cad build <this folder> --render iso\`; the full API is in \`otterflo-cad --help\`.

export default function model({ cad, params }) {
  const { width, depth, height, wall, cornerRadius, vents, layout } = params;
  const lid = 2.5; // lid thickness
  const lip = 3; // how far the lid's lip reaches into the box
  const clearance = 0.25; // gap between the lip and the walls
  const boss = 7; // screw boss diameter
  const outerRadius = Math.min(cornerRadius, width / 2 - 1, depth / 2 - 1);
  const innerRadius = Math.max(outerRadius - wall, 0);
  const inside = [width - 2 * wall, depth - 2 * wall];

  // Bosses sit in the inside corners, a little into both walls.
  const inset = wall + boss / 2 - 0.5;
  const corners = [
    [width / 2 - inset, depth / 2 - inset],
    [-(width / 2 - inset), depth / 2 - inset],
    [width / 2 - inset, -(depth / 2 - inset)],
    [-(width / 2 - inset), -(depth / 2 - inset)],
  ];

  // The base: a rounded shell, open at the top.
  let base = cad
    .box({ size: [width, depth, height], radius: outerRadius })
    .subtract(cad.box({ size: [...inside, height], radius: innerRadius }).translate(0, 0, wall));
  for (const [x, y] of corners) {
    const post = cad.cylinder({ diameter: boss, height: height - wall }).translate(x, y, wall);
    const pilot = cad.cylinder({ diameter: 2.5, height: height - wall - 1 }).translate(x, y, wall + 1.01);
    base = base.add(post).subtract(pilot);
  }

  // A row of vertical slots through the front wall.
  if (vents) {
    const count = Math.max(1, Math.min(12, Math.floor((width - 2 * outerRadius - 16) / 5)));
    const slot = cad
      .slot({ length: height * 0.45, width: 2.4 })
      .rotate(90)
      .extrude({ height: wall * 3, center: true })
      .rotateX(90)
      .translate(0, -depth / 2 + wall / 2, height * 0.55);
    base = base.subtract(slot.linearPattern({ count, step: [5, 0, 0], center: true }));
  }

  // The lid: a plate with a lip that fits inside the walls, cut back at the bosses.
  const lipOutside = [inside[0] - 2 * clearance, inside[1] - 2 * clearance];
  const lipRing = cad
    .rect({ size: lipOutside, radius: Math.max(innerRadius - clearance, 0) })
    .subtract(cad.rect({ size: [lipOutside[0] - 3.2, lipOutside[1] - 3.2], radius: Math.max(innerRadius - clearance - 1.6, 0) }))
    .extrude({ height: lip })
    .translate(0, 0, -lip);
  const notch = inset + boss / 2 + clearance;
  const notches = [1, -1].flatMap((sx) =>
    [1, -1].map((sy) => cad.box({ size: [2 * notch, 2 * notch, lip + 1] }).translate((sx * width) / 2, (sy * depth) / 2, -lip - 0.5)),
  );
  const holes = corners.map(([x, y]) =>
    cad
      .cylinder({ diameter: 3.2, height: lid + 2 })
      .translate(0, 0, -1)
      .add(cad.cone({ diameter: 3.2, topDiameter: 6.4, height: 1.6 }).translate(0, 0, lid - 1.2)) // countersink
      .translate(x, y, 0),
  );
  let top = cad
    .box({ size: [width, depth, lid], radius: outerRadius })
    .add(lipRing.subtract(notches))
    .subtract(holes);

  // Assembled: the lid on the box. Print: the lid flipped, beside the box.
  top = layout === "print" ? top.rotateX(180).translate(0, depth + 10, lid) : top.translate(0, 0, height);

  return [
    { name: "Enclosure/Base", solid: base, color: "#8C9BB0" },
    { name: "Enclosure/Lid", solid: top, color: "#D3DAE4" },
  ];
}
`;
}

/** The files of a new CAD model named `name`: design.json, model.js and params.json. */
export function starterFiles(name: string): Record<string, string> {
  return {
    "design.json": `${JSON.stringify({ kind: "cad", units: "mm" }, null, 2)}\n`,
    "model.js": modelSource(name),
    "params.json": `${JSON.stringify(STARTER_PARAMS, null, 2)}\n`,
  };
}
