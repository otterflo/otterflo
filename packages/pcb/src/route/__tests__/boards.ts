import { layoutText } from "../../samples.js";

/*
 * Boards for the router's tests and benchmark, beyond the core's samples:
 * - dense: 25 parts on 50 × 40mm, a TSSOP-20 microcontroller, a regulator, an EEPROM, six LED
 *   channels, an I2C header and a programming header; GND and 3V3 reach almost every part.
 * - qfn: a 0.5mm-pitch QFN-32 fanned out to four headers, its exposed pad on GND, with a 45°
 *   capacitor on the top and another on the bottom (the fine grid, escapes, thermal-pad vias).
 * - lshape: a concave outline, a 30° rotated part, a part on the bottom and a keepout.
 * - cells(nx, ny): a generated board of nx × ny cells of 25 × 26mm, each an SOIC-8 with four
 *   resistors across it and two capacitors on GND and VCC, cells chained by long signals
 *   (cells(4, 3): 84 parts on 100 × 80mm).
 */

export const DENSE_CIRCUIT = `// Six LEDs driven by a microcontroller, with an EEPROM on I2C.
export default function circuit({ pcb }) {
  const J1 = pcb.part({ ref: "J1", footprint: "PinHeader_1x04_2.54", value: "Power + I2C", pins: ["VIN", "GND", "SDA", "SCL"] });
  const U1 = pcb.part({ ref: "U1", footprint: "SOT-23-5", value: "LDO 3.3V", pins: { 1: "VIN", 2: "GND", 3: "EN", 4: "NC", 5: "VOUT" } });
  const C1 = pcb.part({ ref: "C1", footprint: "C_0805", value: "1uF" });
  const C2 = pcb.part({ ref: "C2", footprint: "C_0805", value: "1uF" });
  const U2 = pcb.part({
    ref: "U2", footprint: "TSSOP-20", value: "MCU",
    pins: { 1: "VDD", 2: "PA0", 3: "PA1", 4: "PA2", 5: "PA3", 6: "PA4", 7: "PA5", 8: "PA6", 9: "PA7", 10: "GND",
            11: "PB0", 12: "PB1", 13: "SDA", 14: "SCL", 15: "SWDIO", 16: "SWCLK", 17: "NRST", 18: "PB5", 19: "PB6", 20: "VDDA" },
  });
  const C3 = pcb.part({ ref: "C3", footprint: "C_0603", value: "100nF" });
  const C4 = pcb.part({ ref: "C4", footprint: "C_0603", value: "100nF" });
  const R1 = pcb.part({ ref: "R1", footprint: "R_0603", value: "4.7k" });
  const R2 = pcb.part({ ref: "R2", footprint: "R_0603", value: "4.7k" });
  const U3 = pcb.part({ ref: "U3", footprint: "SOIC-8", value: "EEPROM", pins: ["A0", "A1", "A2", "VSS", "SDA", "SCL", "WP", "VCC"] });
  const C5 = pcb.part({ ref: "C5", footprint: "C_0603", value: "100nF" });
  const J2 = pcb.part({ ref: "J2", footprint: "PinHeader_2x03_2.54", value: "SWD", pins: ["3V3", "SWDIO", "GND", "SWCLK", "NRST", "NC"] });
  const TP1 = pcb.part({ ref: "TP1", footprint: "TestPoint", value: "GND" });

  const gnd = [J1.pin("GND"), U1.pin("GND"), C1.pin(2), C2.pin(2), U2.pin("GND"), C3.pin(2), C4.pin(2),
    U3.pin("A0"), U3.pin("A1"), U3.pin("A2"), U3.pin("VSS"), U3.pin("WP"), C5.pin(2), J2.pin("GND"), TP1.pin(1)];
  const v33 = [U1.pin("VOUT"), C2.pin(1), U2.pin("VDD"), U2.pin("VDDA"), C3.pin(1), C4.pin(1), R1.pin(1), R2.pin(1), U3.pin("VCC"), C5.pin(1), J2.pin("3V3")];
  const pins = ["PA0", "PA1", "PA2", "PA3", "PA4", "PA5"];
  pins.forEach((name, i) => {
    const R = pcb.part({ ref: "R" + (i + 3), footprint: "R_0603", value: "1k" });
    const D = pcb.part({ ref: "D" + (i + 1), footprint: "LED_0603", value: "Red" });
    pcb.net("LED" + (i + 1), [U2.pin(name), R.pin(1)]);
    pcb.connect(R.pin(2), D.pin("A"));
    gnd.push(D.pin("K"));
  });

  pcb.net("VIN", [J1.pin("VIN"), U1.pin("VIN"), U1.pin("EN"), C1.pin(1)]);
  pcb.net("GND", gnd);
  pcb.net("3V3", v33);
  pcb.net("SDA", [J1.pin("SDA"), U2.pin("SDA"), U3.pin("SDA"), R1.pin(2)]);
  pcb.net("SCL", [J1.pin("SCL"), U2.pin("SCL"), U3.pin("SCL"), R2.pin(2)]);
  pcb.net("SWDIO", [U2.pin("SWDIO"), J2.pin("SWDIO")]);
  pcb.net("SWCLK", [U2.pin("SWCLK"), J2.pin("SWCLK")]);
  pcb.net("NRST", [U2.pin("NRST"), J2.pin("NRST")]);
}
`;

const ledPlacements: Record<string, { x: number; y: number; rotation?: number }> = {};
for (let i = 0; i < 6; i++) {
  ledPlacements[`R${i + 3}`] = { x: 9 + i * 5, y: 10 };
  ledPlacements[`D${i + 1}`] = { x: 9 + i * 5, y: 5.5 };
}

export const DENSE_LAYOUT = {
  board: { outline: { width: 50, height: 40, cornerRadius: 2 }, layers: 2, thickness: 1.6 },
  rules: { clearance: 0.2, trackWidth: 0.25, minTrackWidth: 0.15, viaDiameter: 0.6, viaDrill: 0.3, minHole: 0.3, edgeClearance: 0.3, maskMargin: 0.05, silkWidth: 0.15, netWidths: { GND: 0.4, "3V3": 0.4, VIN: 0.4 } },
  placements: {
    J1: { x: 4, y: 22 },
    U1: { x: 12, y: 33 },
    C1: { x: 12, y: 36.5 },
    C2: { x: 16.5, y: 33, rotation: 90 },
    U2: { x: 25, y: 22 },
    C3: { x: 25, y: 27.5 },
    C4: { x: 25, y: 16.5 },
    R1: { x: 33, y: 30 },
    R2: { x: 33, y: 27 },
    U3: { x: 39, y: 20 },
    C5: { x: 39, y: 25 },
    J2: { x: 45, y: 32 },
    TP1: { x: 46, y: 10 },
    ...ledPlacements,
  },
  tracks: [],
  vias: [],
  zones: [],
};

const RULES = { clearance: 0.2, trackWidth: 0.25, minTrackWidth: 0.15, viaDiameter: 0.6, viaDrill: 0.3, minHole: 0.3, edgeClearance: 0.3, maskMargin: 0.05, silkWidth: 0.15, netWidths: {} };

export const QFN_CIRCUIT = `// A QFN-32's pins fanned out to four headers.
export default function circuit({ pcb }) {
  const U1 = pcb.part({ ref: "U1", footprint: "QFN-32", value: "MCU" });
  const J = [1, 2, 3, 4].map((i) => pcb.part({ ref: "J" + i, footprint: "PinHeader_1x08_2.54" }));
  for (let p = 1; p <= 32; p++) {
    const side = Math.floor((p - 1) / 8);
    const k = (p - 1) % 8;
    if (p === 8 || p === 24) pcb.net("GND", [U1.pin(p), U1.pin("EP"), J[side].pin(k + 1)]);
    else pcb.net("S" + p, [U1.pin(p), J[side].pin(k + 1)]);
  }
  const C1 = pcb.part({ ref: "C1", footprint: "C_0402", value: "100nF" });
  const C2 = pcb.part({ ref: "C2", footprint: "C_0402", value: "100nF" });
  pcb.connect(C1.pin(1), U1.pin(9));
  pcb.connect(C1.pin(2), "GND");
  pcb.connect(C2.pin(1), U1.pin(25));
  pcb.connect(C2.pin(2), "GND");
}
`;

export const QFN_LAYOUT = {
  board: { outline: { width: 40, height: 40, cornerRadius: 1 }, layers: 2, thickness: 1.6 },
  rules: RULES,
  placements: {
    U1: { x: 20, y: 20 },
    J1: { x: 4, y: 20 },
    J2: { x: 20, y: 4, rotation: 90 },
    J3: { x: 36, y: 20 },
    J4: { x: 20, y: 36, rotation: 90 },
    C1: { x: 15, y: 26, rotation: 45 },
    C2: { x: 26, y: 15, rotation: 45, side: "bottom" },
  },
  tracks: [],
  vias: [],
  zones: [],
};

export const LSHAPE_CIRCUIT = `// Two amplifiers and a header on an L-shaped board.
export default function circuit({ pcb }) {
  const U1 = pcb.part({ ref: "U1", footprint: "SOIC-8", value: "Amp" });
  const U2 = pcb.part({ ref: "U2", footprint: "SOIC-8", value: "Amp" });
  const J1 = pcb.part({ ref: "J1", footprint: "PinHeader_1x08_2.54" });
  for (let p = 1; p <= 8; p++) pcb.net("N" + p, [U1.pin(p), U2.pin(9 - p), J1.pin(p)]);
}
`;

export const LSHAPE_LAYOUT = {
  board: { outline: [[0, 0], [40, 0], [40, 15], [15, 15], [15, 40], [0, 40]], layers: 2, thickness: 1.6 },
  rules: { ...RULES, edgeClearance: 0.5 },
  placements: { U1: { x: 9.5, y: 33, rotation: 30 }, U2: { x: 32, y: 7, side: "bottom", rotation: 90 }, J1: { x: 3, y: 26 } },
  tracks: [],
  vias: [],
  zones: [],
  keepouts: [{ layer: "both", rect: { x: 8, y: 2, width: 4, height: 14 }, vias: true }],
};

const files = (circuit: string, layout: unknown) => ({
  "design.json": JSON.stringify({ kind: "pcb", units: "mm" }, null, 2) + "\n",
  "circuit.js": circuit,
  "layout.json": layoutText(layout),
});

export const dense = files(DENSE_CIRCUIT, DENSE_LAYOUT);
export const qfn = files(QFN_CIRCUIT, QFN_LAYOUT);
export const lshape = files(LSHAPE_CIRCUIT, LSHAPE_LAYOUT);

export function cells(nx: number, ny: number) {
  const lines = ["// Generated: SOIC-8 cells with resistors and capacitors, chained by long signals.", "export default function circuit({ pcb }) {"];
  const placements: Record<string, { x: number; y: number; rotation?: number }> = {};
  const gnd: string[] = [];
  const vcc: string[] = [];
  let cell = 0;
  for (let cx = 0; cx < nx; cx++) {
    for (let cy = 0; cy < ny; cy++) {
      const ox = 12.5 + cx * 25;
      const oy = 13 + cy * 26;
      const u = `U${cell + 1}`;
      lines.push(`  const ${u} = pcb.part({ ref: "${u}", footprint: "SOIC-8" });`);
      placements[u] = { x: ox, y: oy };
      for (let k = 0; k < 4; k++) {
        const r = `R${cell * 4 + k + 1}`;
        lines.push(`  const ${r} = pcb.part({ ref: "${r}", footprint: "R_0603" });`);
        placements[r] = { x: ox - 6 + k * 4, y: oy + 7, rotation: 90 };
        lines.push(`  pcb.connect(${u}.pin(${k + 1}), ${r}.pin(1));`, `  pcb.connect(${u}.pin(${8 - k}), ${r}.pin(2));`);
      }
      for (let k = 0; k < 2; k++) {
        const c = `C${cell * 2 + k + 1}`;
        lines.push(`  const ${c} = pcb.part({ ref: "${c}", footprint: "C_0603" });`);
        placements[c] = { x: ox - 4 + k * 8, y: oy - 6 };
        gnd.push(`${c}.pin(2)`);
        vcc.push(`${c}.pin(1)`);
      }
      cell++;
    }
  }
  for (let i = 0; i + 1 < cell; i++) lines.push(`  pcb.connect(R${i * 4 + 2}.pin(2), R${(i + 1) * 4 + 3}.pin(1));`);
  lines.push(`  pcb.net("GND", [${gnd.join(", ")}]);`, `  pcb.net("VCC", [${vcc.join(", ")}]);`, "}", "");
  const layout = {
    board: { outline: { width: nx * 25, height: ny * 26 + 2, cornerRadius: 2 }, layers: 2, thickness: 1.6 },
    rules: { ...RULES, netWidths: { GND: 0.4, VCC: 0.4 } },
    placements,
    tracks: [],
    vias: [],
    zones: [],
  };
  return files(lines.join("\n"), layout);
}
