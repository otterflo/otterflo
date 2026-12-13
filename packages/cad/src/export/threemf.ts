import { normalizeHex } from "../color.js";
import type { CadPart } from "../types.js";
import { zipStore } from "./zip.js";

/*
 * 3MF (3D Manufacturing Format): a zip of XML. One object per part with its name and color,
 * millimeters, all on the build plate where the model put them. Slicers open it as an assembly.
 */

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>
`;

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
`;

function xml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function n(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 1e5) / 1e5);
}

export function modelXml(parts: CadPart[], title: string): string {
  const out: string[] = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>\n');
  out.push('<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n');
  out.push(`  <metadata name="Title">${xml(title)}</metadata>\n`);
  out.push('  <metadata name="Application">Otterflo</metadata>\n');
  out.push("  <resources>\n");
  out.push('    <basematerials id="1">\n');
  for (const part of parts) out.push(`      <base name="${xml(part.name)}" displaycolor="${normalizeHex(part.color)}FF"/>\n`);
  out.push("    </basematerials>\n");
  parts.forEach((part, i) => {
    const p = part.mesh.positions;
    const ix = part.mesh.indices;
    out.push(`    <object id="${i + 2}" type="model" name="${xml(part.name)}" pid="1" pindex="${i}">\n      <mesh>\n        <vertices>\n`);
    for (let v = 0; v < p.length; v += 3) out.push(`          <vertex x="${n(p[v]!)}" y="${n(p[v + 1]!)}" z="${n(p[v + 2]!)}"/>\n`);
    out.push("        </vertices>\n        <triangles>\n");
    for (let t = 0; t < ix.length; t += 3) out.push(`          <triangle v1="${ix[t]}" v2="${ix[t + 1]}" v3="${ix[t + 2]}"/>\n`);
    out.push("        </triangles>\n      </mesh>\n    </object>\n");
  });
  out.push("  </resources>\n  <build>\n");
  parts.forEach((_, i) => out.push(`    <item objectid="${i + 2}"/>\n`));
  out.push("  </build>\n</model>\n");
  return out.join("");
}

export function to3mf(parts: CadPart[], title = "Model"): Uint8Array {
  const encoder = new TextEncoder();
  return zipStore([
    { name: "[Content_Types].xml", data: encoder.encode(CONTENT_TYPES) },
    { name: "_rels/.rels", data: encoder.encode(RELS) },
    { name: "3D/3dmodel.model", data: encoder.encode(modelXml(parts, title)) },
  ]);
}
