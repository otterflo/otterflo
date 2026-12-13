// Builds dist/:
// - cli.js, the otterflo-cad CLI in one file, with the kernel's .wasm and the API reference beside
//   it, so the folder alone runs anywhere Node does (the agent images copy it): node dist/cli.js;
// - starter.js and its types, for @otterflo/cad/starter on Node (the product API writes a new
//   model's files with it and never loads the geometry kernel).
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const require = createRequire(join(root, "package.json"));

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await build({
  entryPoints: [join(root, "src/cli.ts")],
  outfile: join(dist, "cli.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  legalComments: "eof",
  banner: { js: "#!/usr/bin/env node" },
  logLevel: "warning",
});

await build({
  entryPoints: [join(root, "src/starter.ts")],
  outfile: join(dist, "starter.js"),
  bundle: true,
  platform: "neutral",
  format: "esm",
  target: "es2022",
  logLevel: "warning",
});
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", join(root, "tsconfig.build.json")], { stdio: "inherit" });

const kernelWasm = require.resolve("manifold-3d/manifold.wasm");
copyFileSync(kernelWasm, join(dist, "manifold.wasm"));
copyFileSync(join(root, "README.md"), join(dist, "README.md"));
copyFileSync(join(root, "LICENSE"), join(dist, "LICENSE"));
// What cli.js and manifold.wasm carry from other projects, with their licenses.
const thirdParty = [
  { name: "manifold-3d (the geometry kernel, in cli.js and manifold.wasm)", license: join(dirname(kernelWasm), "LICENSE") },
  { name: "acorn (the JavaScript parser that reads model.js, in cli.js)", license: join(dirname(require.resolve("acorn/package.json")), "LICENSE") },
];
writeFileSync(
  join(dist, "THIRD_PARTY_LICENSES"),
  thirdParty.map((p) => `${p.name}\n${"=".repeat(p.name.length)}\n\n${readFileSync(p.license, "utf8").trim()}\n`).join("\n\n"),
);
// The folder is ESM wherever it's copied, with or without this package around it.
writeFileSync(join(dist, "package.json"), `${JSON.stringify({ type: "module", private: true }, null, 2)}\n`);
chmodSync(join(dist, "cli.js"), 0o755);
console.log("Built dist/cli.js (with manifold.wasm and README.md) and dist/starter.js");
