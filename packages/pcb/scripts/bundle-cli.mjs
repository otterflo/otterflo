// Bundles the CLI into one file, dist/cli.js, with no dependencies (contracts: "CLIs in the agent
// sandboxes"), and puts the README beside it for `otterflo-pcb docs`.
import { chmodSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));

await build({
  entryPoints: [`${root}/src/cli.ts`],
  outfile: `${root}/dist/cli.js`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  banner: { js: "#!/usr/bin/env node" },
  legalComments: "none",
  logLevel: "warning",
});
chmodSync(`${root}/dist/cli.js`, 0o755);
copyFileSync(`${root}/README.md`, `${root}/dist/README.md`);
