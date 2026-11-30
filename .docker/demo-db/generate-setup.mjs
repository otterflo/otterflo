// Writes 20-otterflo-setup.sql, the demo's database roles and masked views (masking layer (a)),
// with the API's own generator and the rules in demo-source.json. Run it from apps/api, after
// changing the rules:
//
//   cd apps/api && node --import @swc-node/register/esm-register ../../.docker/demo-db/generate-setup.mjs
import { writeFileSync } from 'node:fs';
import { setupScript } from '../../apps/api/src/sources/lib/setup-script.ts';
import { demo, demoCatalog, demoRules } from './demo-source.mjs';

// Audience ids are the names here; the script never shows them.
const idsByName = Object.fromEntries(demo.audiences.map((audience) => [audience.name, audience.name]));
const rules = {};
for (const rule of demoRules(idsByName)) {
  rules[rule.schema] ??= {};
  rules[rule.schema][rule.table] ??= {};
  rules[rule.schema][rule.table][rule.column] = { default: rule.default, audiences: rule.audiences, mask: rule.mask };
}
const script = setupScript(
  {
    sourceName: demo.name,
    loginRole: demo.connection.user,
    schema: demo.schemas[0],
    catalog: demoCatalog(),
    rules,
    audiences: [
      { id: null, name: 'Default', dbRole: demo.defaultDbRole },
      ...demo.audiences.map((audience) => ({ id: audience.name, name: audience.name, dbRole: audience.dbRole })),
    ],
  },
  new Date('2026-11-23T00:00:00Z'),
);
writeFileSync(new URL('./20-otterflo-setup.sql', import.meta.url), script);
console.log('Wrote .docker/demo-db/20-otterflo-setup.sql');
