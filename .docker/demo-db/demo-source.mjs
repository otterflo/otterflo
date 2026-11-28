// The demo source (demo-source.json) as the API takes it: its column rules for
// PATCH /v1/plugins/databases/:id/rules, and its audiences for PUT /v1/plugins/databases/:id/audiences.
// Shared by add-demo-source.mjs, generate-setup.mjs and the API's e2e test. Plain JavaScript, no
// dependencies.
import { readFileSync } from 'node:fs';

export const demo = JSON.parse(readFileSync(new URL('./demo-source.json', import.meta.url), 'utf8'));

/**
 * The rules, with each audience's levels under its id. `idsByName` maps audience names
 * (Support, Finance) to their ids on the source.
 */
export function demoRules(idsByName) {
  const columns = [];
  const [first, ...named] = demo.levelOrder;
  if (first !== 'default') throw new Error('levelOrder starts with default');
  for (const [table, byColumn] of Object.entries(demo.tables)) {
    for (const [column, entry] of Object.entries(byColumn)) {
      const audiences = {};
      named.forEach((name, index) => {
        audiences[idsByName[name]] = entry[index + 1];
      });
      const rule = { schema: demo.schemas[0], table, column, default: entry[0], audiences };
      if (entry[named.length + 1]) rule.mask = entry[named.length + 1];
      columns.push(rule);
    }
  }
  return columns;
}

/**
 * The catalog the API would introspect, for generating the setup script without a database: its
 * tables by name, as the introspection lists them, and their columns in the tables' order.
 */
export function demoCatalog() {
  return {
    truncated: false,
    tables: Object.entries(demo.tables)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, byColumn]) => ({
        schema: demo.schemas[0],
        name,
        kind: 'table',
        rows: 0,
        columns: Object.keys(byColumn).map((column) => ({ name: column, type: 'text', nullable: true, primaryKey: false })),
      })),
  };
}
