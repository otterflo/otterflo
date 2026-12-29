import { starterFiles } from "@otterflo/pcb/starter";
import { ChipIcon, CircuitBoardIcon, Flowchart01Icon, LeftToRightListBulletIcon } from "@otterflo/ui/lib/icons";
import type { DesignKind, KindExportContext } from "../registry";
import { PCB_FILES } from "./use-pcb";
import { lazyPart } from "@/lib/lazy-part";

/*
 * The PCB kind of design (`"kind": "pcb"` in design.json): Board, Schematic and BOM, with
 * circuit.js and layout.json in Code, and Share making the fab files.
 */

// Its code comes with the first board somebody opens.
const PcbView = lazyPart(() => import("./pcb-view").then((module) => ({ default: module.PcbView })));

const MEDIA: Record<string, string> = { zip: "application/zip", csv: "text/csv", gbr: "application/vnd.gerber", drl: "text/plain", txt: "text/plain" };

const mediaType = (name: string) => MEDIA[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";

/** Export: the fab files (Gerbers, drill and BOM and a zip of them) into fab/, and the zip handed to the person. */
export async function exportFab(context: KindExportContext): Promise<void> {
  const files: Record<string, string> = {};
  for (const name of PCB_FILES) {
    const file = context.design.files[name];
    if (file) files[name] = file.text;
  }
  const { files: out } = await context.runner.run<{ files: Record<string, Uint8Array> }>("export", { files, format: "fab", name: context.design.name });
  const names = Object.keys(out).sort();
  for (const name of names) await context.writeFile(`fab/${name}`, out[name]!, mediaType(name));
  const zip = names.find((n) => n.endsWith(".zip"));
  if (zip) context.download(zip, out[zip]!, "application/zip");
}

export const pcbKind: DesignKind = {
  id: "pcb",
  label: "PCB",
  icon: ChipIcon,
  views: [
    { id: "board", label: "Board", icon: CircuitBoardIcon },
    { id: "schematic", label: "Schematic", icon: Flowchart01Icon },
    { id: "bom", label: "BOM", icon: LeftToRightListBulletIcon },
  ],
  sourceFiles: ["circuit.js", "layout.json"],
  starter: (name) => starterFiles(name),
  View: PcbView,
  exportFormats: [{ id: "fab", label: "Files for the factory", note: "Gerbers, drill and BOM" }],
  onExport: exportFab,
};
