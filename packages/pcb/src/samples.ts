import { parseLayout, serializeLayout } from "./layout.js";

/*
 * Sample circuits: the starter every new PCB opens with (a 555 blinker), a 21-part sensor board,
 * and a broken circuit for error states. Each is a design's files.
 */

export const BLINKER_CIRCUIT = `// A 555 timer blinking an LED about once a second, powered from a 2-pin header.
// Parts and nets only: where they sit is in layout.json. Millimeters throughout.
export default function circuit({ pcb, params }) {
  const U1 = pcb.part({
    ref: "U1",
    footprint: "SOIC-8",
    value: "NE555",
    mpn: "NE555DR",
    pins: { 1: "GND", 2: "TRIG", 3: "OUT", 4: "RESET", 5: "CTRL", 6: "THR", 7: "DIS", 8: "VCC" },
  });

  // Timing: f ≈ 1.44 / ((R1 + 2·R2) · C1) ≈ 1 Hz.
  const R1 = pcb.part({ ref: "R1", footprint: "R_0805", value: "1k", mpn: "RC0805FR-071KL" });
  const R2 = pcb.part({ ref: "R2", footprint: "R_0805", value: "68k", mpn: "RC0805FR-0768KL" });
  const C1 = pcb.part({ ref: "C1", footprint: "C_0805", value: "10uF", mpn: "GRM21BR61C106KE15L" });
  const C2 = pcb.part({ ref: "C2", footprint: "C_0805", value: "10nF", mpn: "GRM216R71H103KA01D" });
  const C3 = pcb.part({ ref: "C3", footprint: "C_0805", value: "100nF", mpn: "GRM21BR71H104KA01L" });

  // The LED and its resistor.
  const R3 = pcb.part({ ref: "R3", footprint: "R_0805", value: "470", mpn: "RC0805FR-07470RL" });
  const D1 = pcb.part({ ref: "D1", footprint: "LED_0805", value: "Red", mpn: "LTST-C171KRKT" });

  // Power in: pin 1 is VCC (4.5 to 15 V), pin 2 is ground.
  const J1 = pcb.part({ ref: "J1", footprint: "PinHeader_1x02_2.54", value: "Power", pins: { 1: "VCC", 2: "GND" } });

  pcb.net("VCC", [J1.pin("VCC"), U1.pin("VCC"), U1.pin("RESET"), R1.pin(1), C3.pin(1)]);
  pcb.net("GND", [J1.pin("GND"), U1.pin("GND"), C1.pin(2), C2.pin(2), C3.pin(2), D1.pin("K")]);
  pcb.net("DIS", [U1.pin("DIS"), R1.pin(2), R2.pin(1)]);
  pcb.net("THR", [U1.pin("THR"), U1.pin("TRIG"), R2.pin(2), C1.pin(1)]);
  pcb.net("CTRL", [U1.pin("CTRL"), C2.pin(1)]);
  pcb.net("OUT", [U1.pin("OUT"), R3.pin(1)]);
  pcb.net("LED", [R3.pin(2), D1.pin("A")]);
}
`;

export const BLINKER_LAYOUT = {
  board: { outline: { width: 32, height: 22, cornerRadius: 1.5 }, layers: 2, thickness: 1.6 },
  rules: { clearance: 0.2, trackWidth: 0.25, minTrackWidth: 0.15, viaDiameter: 0.6, viaDrill: 0.3, minHole: 0.3, edgeClearance: 0.3, maskMargin: 0.05, silkWidth: 0.15, netWidths: { VCC: 0.4, GND: 0.4 } },
  placements: {
    J1: { x: 4, y: 11 },
    U1: { x: 16, y: 11 },
    C3: { x: 16, y: 16.5 },
    R1: { x: 22.5, y: 14.5, rotation: 90 },
    R2: { x: 25.5, y: 11, rotation: 90 },
    C1: { x: 25.5, y: 5.5, rotation: 90 },
    C2: { x: 21.5, y: 5.5, rotation: 90 },
    R3: { x: 9.5, y: 5.5, rotation: 180 },
    D1: { x: 9.5, y: 16.5, rotation: 180 },
  },
  tracks: [],
  vias: [],
  zones: [],
};

export const SENSOR_CIRCUIT = `// A small I2C sensor board: a 3.3 V regulator, a microcontroller, an EEPROM, two LEDs,
// a programming header and four mounting holes.
export default function circuit({ pcb, params }) {
  const J1 = pcb.part({ ref: "J1", footprint: "PinHeader_1x04_2.54", value: "I2C + power", pins: ["VIN", "GND", "SDA", "SCL"] });
  const J2 = pcb.part({ ref: "J2", footprint: "PinHeader_1x03_2.54", value: "UPDI", pins: ["UPDI", "3V3", "GND"] });

  // 3.3 V from 5 V.
  const U1 = pcb.part({ ref: "U1", footprint: "SOT-23-5", value: "AP2112K-3.3", mpn: "AP2112K-3.3TRG1", pins: { 1: "VIN", 2: "GND", 3: "EN", 4: "NC", 5: "VOUT" } });
  const C1 = pcb.part({ ref: "C1", footprint: "C_0805", value: "1uF", mpn: "GRM21BR71C105KA01L" });
  const C2 = pcb.part({ ref: "C2", footprint: "C_0805", value: "1uF", mpn: "GRM21BR71C105KA01L" });

  // The microcontroller and the EEPROM, each with its decoupling capacitor.
  const U2 = pcb.part({
    ref: "U2", footprint: "SOIC-14", value: "ATtiny1614", mpn: "ATTINY1614-SSNR",
    pins: { 1: "VDD", 2: "PA4", 3: "PA5", 4: "PA6", 5: "PA7", 6: "PB3", 7: "PB2", 8: "SDA", 9: "SCL", 10: "UPDI", 11: "PA1", 12: "PA2", 13: "PA3", 14: "GND" },
  });
  const U3 = pcb.part({ ref: "U3", footprint: "SOIC-8", value: "24LC256", mpn: "24LC256-I/SN", pins: ["A0", "A1", "A2", "VSS", "SDA", "SCL", "WP", "VCC"] });
  const C3 = pcb.part({ ref: "C3", footprint: "C_0603", value: "100nF", mpn: "GRM188R71H104KA93D" });
  const C4 = pcb.part({ ref: "C4", footprint: "C_0603", value: "100nF", mpn: "GRM188R71H104KA93D" });

  // I2C pull-ups.
  const R1 = pcb.part({ ref: "R1", footprint: "R_0603", value: "4.7k", mpn: "RC0603FR-074K7L" });
  const R2 = pcb.part({ ref: "R2", footprint: "R_0603", value: "4.7k", mpn: "RC0603FR-074K7L" });

  // A power LED and a status LED.
  const R3 = pcb.part({ ref: "R3", footprint: "R_0603", value: "1k", mpn: "RC0603FR-071KL" });
  const D1 = pcb.part({ ref: "D1", footprint: "LED_0603", value: "Green", mpn: "LTST-C191KGKT" });
  const R4 = pcb.part({ ref: "R4", footprint: "R_0603", value: "1k", mpn: "RC0603FR-071KL" });
  const D2 = pcb.part({ ref: "D2", footprint: "LED_0603", value: "Blue", mpn: "LTST-C191TBKT" });

  for (const ref of ["H1", "H2", "H3", "H4"]) pcb.part({ ref, footprint: "MountingHole_M3" });
  const TP1 = pcb.part({ ref: "TP1", footprint: "TestPoint", value: "3V3" });
  const TP2 = pcb.part({ ref: "TP2", footprint: "TestPoint", value: "GND" });

  pcb.net("VIN", [J1.pin("VIN"), U1.pin("VIN"), U1.pin("EN"), C1.pin(1)]);
  pcb.net("3V3", [U1.pin("VOUT"), C2.pin(1), U2.pin("VDD"), C3.pin(1), U3.pin("VCC"), C4.pin(1), R1.pin(1), R2.pin(1), R3.pin(1), J2.pin("3V3"), TP1.pin(1)]);
  pcb.net("GND", [
    J1.pin("GND"), J2.pin("GND"), U1.pin("GND"), C1.pin(2), C2.pin(2), U2.pin("GND"), C3.pin(2),
    U3.pin("VSS"), U3.pin("A0"), U3.pin("A1"), U3.pin("A2"), U3.pin("WP"), C4.pin(2), D1.pin("K"), D2.pin("K"), TP2.pin(1),
  ]);
  pcb.net("SDA", [J1.pin("SDA"), U2.pin("SDA"), U3.pin("SDA"), R1.pin(2)]);
  pcb.net("SCL", [J1.pin("SCL"), U2.pin("SCL"), U3.pin("SCL"), R2.pin(2)]);
  pcb.net("UPDI", [J2.pin("UPDI"), U2.pin("UPDI")]);
  pcb.connect(R3.pin(2), D1.pin("A"));
  pcb.net("STATUS", [U2.pin("PA4"), R4.pin(1)]);
  pcb.connect(R4.pin(2), D2.pin("A"));
}
`;

export const SENSOR_LAYOUT = {
  board: { outline: { width: 50, height: 36, cornerRadius: 2 }, layers: 2, thickness: 1.6 },
  rules: { clearance: 0.2, trackWidth: 0.25, minTrackWidth: 0.15, viaDiameter: 0.6, viaDrill: 0.3, minHole: 0.3, edgeClearance: 0.3, maskMargin: 0.05, silkWidth: 0.15, netWidths: { "3V3": 0.4, GND: 0.4, VIN: 0.4 } },
  placements: {
    J1: { x: 4.5, y: 18 },
    U1: { x: 12, y: 27 },
    C1: { x: 12, y: 31.5 },
    C2: { x: 17, y: 27, rotation: 90 },
    U2: { x: 26, y: 18 },
    C3: { x: 26, y: 25 },
    U3: { x: 38, y: 18 },
    C4: { x: 38, y: 23.5 },
    R1: { x: 33, y: 10, rotation: 90 },
    R2: { x: 35.5, y: 10, rotation: 90 },
    R3: { x: 12, y: 10 },
    D1: { x: 12, y: 7 },
    R4: { x: 19, y: 10 },
    D2: { x: 19, y: 7 },
    J2: { x: 45.5, y: 18 },
    H1: { x: 4, y: 4 },
    H2: { x: 46, y: 4 },
    H3: { x: 4, y: 32 },
    H4: { x: 46, y: 32 },
    TP1: { x: 41, y: 29 },
    TP2: { x: 41, y: 7 },
  },
  tracks: [],
  vias: [],
  zones: [],
};

export const BROKEN_CIRCUIT = `// A circuit with a mistake on line 7: R1 has pins 1 and 2 only.
export default function circuit({ pcb }) {
  const R1 = pcb.part({ ref: "R1", footprint: "R_0805", value: "10k" });
  const J1 = pcb.part({ ref: "J1", footprint: "PinHeader_1x02_2.54" });

  pcb.net("VCC", [J1.pin(1), R1.pin(1)]);
  pcb.net("GND", [J1.pin(2), R1.pin(3)]);
}
`;

export const BROKEN_LAYOUT = {
  board: { outline: { width: 20, height: 12, cornerRadius: 1 }, layers: 2, thickness: 1.6 },
  placements: { R1: { x: 12, y: 6 }, J1: { x: 4, y: 6 } },
  tracks: [],
  vias: [],
  zones: [],
};

const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
/** layout.json's text as Otterflo writes it: every rule spelled out, points on one line. */
export const layoutText = (v: unknown) => serializeLayout(parseLayout(JSON.stringify(v)));

export type DesignFiles = Record<string, string>;

/** Sample designs by name: their files, as a design folder holds them. */
export const samples: Record<"blinker" | "sensor" | "broken", { name: string; files: DesignFiles }> = {
  blinker: { name: "Blinker", files: { "design.json": json({ kind: "pcb", units: "mm" }), "circuit.js": BLINKER_CIRCUIT, "layout.json": layoutText(BLINKER_LAYOUT) } },
  sensor: { name: "Sensor board", files: { "design.json": json({ kind: "pcb", units: "mm" }), "circuit.js": SENSOR_CIRCUIT, "layout.json": layoutText(SENSOR_LAYOUT) } },
  broken: { name: "Broken circuit", files: { "design.json": json({ kind: "pcb", units: "mm" }), "circuit.js": BROKEN_CIRCUIT, "layout.json": layoutText(BROKEN_LAYOUT) } },
};
