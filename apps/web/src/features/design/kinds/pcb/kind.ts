import { starterFiles } from "@otterflo/pcb/starter";
import { ChipIcon } from "@otterflo/ui/lib/icons";
import { PcbView } from "./pcb-view";
import type { DesignKind, KindExportContext } from "../registry";
import { PCB_FILES } from "./use-pcb";

/*
 * The PCB kind of design (`"kind": "pcb"` in design.json): Board, Schematic and BOM, with
 * circuit.js and layout.json in Code, and Export writing the fab files.
 */

const MEDIA: Record<string, string> = { zip: "application/zip", csv: "text/csv", gbr: "application/vnd.gerber", drl: "text/plain", txt: "text/plain" };

const mediaType = (name: string) => MEDIA[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";

/** Export: the fab files (Gerbers, drill, BOM, positions and a zip of them) into fab/, and the zip handed to the person. */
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
    { id: "board", label: "Board" },
    { id: "schematic", label: "Schematic" },
    { id: "bom", label: "BOM" },
  ],
  sourceFiles: ["circuit.js", "layout.json"],
  starter: (name) => starterFiles(name),
  View: PcbView,
  exportLabel: "Export",
  onExport: exportFab,
};
