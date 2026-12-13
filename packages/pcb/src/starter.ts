import { BLINKER_CIRCUIT, BLINKER_LAYOUT, layoutText } from "./samples.js";

/*
 * A new PCB's files (contracts: "New design"): a 555 timer blinking an LED, with its parts placed
 * on a 32 × 22mm board, ready to route.
 */
export function starterFiles(name: string): Record<string, string> {
  const title = String(name ?? "").trim() || "Board";
  return {
    "design.json": JSON.stringify({ kind: "pcb", units: "mm" }, null, 2) + "\n",
    "circuit.js": BLINKER_CIRCUIT.replace(/^\/\/ A 555 timer/, `// ${title.replace(/\n/g, " ")}: a 555 timer`),
    "layout.json": layoutText(BLINKER_LAYOUT),
  };
}
