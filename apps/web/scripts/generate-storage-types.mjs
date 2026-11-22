// Generates src/lib/storage/schema.gen.ts from contracts/storage-api.yaml.
//
// A plain YAML scalar may not contain ": ", and one description in the contract does
// (`Cache-Control: private, …`). Such summary and description values are quoted in
// memory before generating; the contract file itself is never changed.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import openapiTS, { astToString } from "openapi-typescript";

const contract = fileURLToPath(new URL("../../../contracts/storage-api.yaml", import.meta.url));
const output = fileURLToPath(new URL("../src/lib/storage/schema.gen.ts", import.meta.url));

function quotePlainScalars(yaml) {
  return yaml.replace(/^(\s*(?:summary|description): )(.+)$/gm, (line, key, value) => {
    const plain = !/^["'|>{[]/.test(value);
    return plain && value.includes(": ") ? key + JSON.stringify(value) : line;
  });
}

const source = quotePlainScalars(await readFile(contract, "utf8"));
const ast = await openapiTS(source);
const banner = "// Generated from contracts/storage-api.yaml by scripts/generate-storage-types.mjs. Do not edit.\n\n";
await writeFile(output, banner + astToString(ast));
console.log(`Wrote ${output}`);
