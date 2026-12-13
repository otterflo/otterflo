import { build, type Built } from "../../evaluate.js";
import { samples } from "../../samples.js";

/*
 * A board that touches every corner of the fab files: the 555 blinker with hand-drawn tracks on
 * both layers, vias, a GND pour on the bottom, a part turned 30°, a part on the bottom, a part not
 * placed (D1), a do-not-populate resistor, a test point and a non-plated mounting hole.
 */

const EXTRA_PARTS = `
  pcb.part({ ref: "H1", footprint: "MountingHole_M3" });
  pcb.part({ ref: "R9", footprint: "R_0603", value: "0", dnp: true });
  const TP1 = pcb.part({ ref: "TP1", footprint: "TestPoint" });
  pcb.net("GND").connect(TP1.pin(1));
}
`;

export function fixtureFiles(change?: (layout: Record<string, unknown>) => void): Record<string, string> {
  const files = { ...samples.blinker.files } as Record<string, string>;
  files["circuit.js"] = files["circuit.js"]!.replace(/\n}\s*$/, EXTRA_PARTS);
  const layout = JSON.parse(files["layout.json"]!) as Record<string, any>;
  delete layout.placements.D1;
  layout.placements.R3 = { x: 9.5, y: 5.5, rotation: 30 };
  layout.placements.C2 = { x: 21.5, y: 5.5, rotation: 90, side: "bottom" };
  layout.placements.H1 = { x: 28.5, y: 18.5 };
  layout.placements.R9 = { x: 12, y: 19.5 };
  layout.placements.TP1 = { x: 7, y: 19 };
  layout.tracks = [
    { net: "OUT", layer: "top", points: [[13.4, 10.365], [11, 8], [11, 5.5]] },
    { net: "VCC", layer: "top", width: 0.4, points: [[4, 12.27], [8, 14], [18.6, 14], [18.6, 12.905]] },
    { net: "GND", layer: "top", width: 0.4, points: [[4, 9.73], [6, 9.73], [6, 8]] },
    { net: "DIS", layer: "bottom", points: [[21, 9], [21, 2.5], [15, 2.5]] },
  ];
  layout.vias = [
    { net: "GND", x: 6, y: 8 },
    { net: "DIS", x: 21, y: 9 },
  ];
  layout.zones = [{ net: "GND", layer: "bottom", outline: "board" }];
  change?.(layout);
  files["layout.json"] = JSON.stringify(layout);
  return files;
}

export function fixture(change?: (layout: Record<string, unknown>) => void): Built {
  return build(fixtureFiles(change));
}
