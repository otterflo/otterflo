// Adds the demo database (demo-db) to a workspace as the source "Larkspur demo", with its
// audiences, column rules and database roles (demo-source.json), and tests it. Run again, it
// brings the source back to those settings. Development only; docs/development.md, "Demo database".
//
//   OTTERFLO_API_KEY=ofk_… node .docker/demo-db/add-demo-source.mjs
//
// The key is an owner's or admin's workspace API key (Settings · API keys). OTTERFLO_API_URL
// defaults to http://api.otterflo.localhost:4300. It makes the team folders the demo uses when the
// workspace has none by those names: Customer data (where the source is), Customer success
// (the Support audience) and Finance (the Finance audience). Add people to those teams to see
// the same query visible, masked or refused.
import { demo, demoRules } from './demo-source.mjs';

const api = (process.env.OTTERFLO_API_URL ?? 'http://api.otterflo.localhost:4300').replace(/\/+$/, '');
const key = process.env.OTTERFLO_API_KEY;
if (!key) {
  console.error('Set OTTERFLO_API_KEY to an owner’s or admin’s workspace API key (ofk_…).');
  process.exit(1);
}

async function call(method, path, body) {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const parsed = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${parsed?.error?.message ?? text}`);
  return parsed;
}

const me = await call('GET', '/v1/me');
const ws = me.activeWorkspaceId;
if (!ws) throw new Error('This key has no workspace.');
const workspace = me.workspaces.find((w) => w.id === ws);
console.log(`Workspace: ${workspace?.name ?? ws}`);

const teams = await call('GET', `/v1/workspaces/${ws}/teams`);
const teamNamed = async (name, color) => {
  const found = teams.find((team) => team.name.toLowerCase() === name.toLowerCase());
  if (found) return found;
  const created = await call('POST', `/v1/workspaces/${ws}/teams`, { name, color });
  console.log(`Made the team folder ${name}`);
  return created;
};
const folder = await teamNamed(demo.folder, 'indigo');
const audienceTeams = {};
for (const [index, audience] of demo.audiences.entries()) {
  audienceTeams[audience.name] = await teamNamed(audience.team, ['orange', 'red', 'violet'][index % 3]);
}

const sources = await call('GET', `/v1/workspaces/${ws}/plugins/databases`);
let source = sources.find((s) => s.name.toLowerCase() === demo.name.toLowerCase());
const settings = { teamId: folder.id, connection: demo.connection, schemas: demo.schemas };
source = source
  ? await call('PATCH', `/v1/plugins/databases/${source.id}`, settings)
  : await call('POST', `/v1/workspaces/${ws}/plugins/databases`, { name: demo.name, kind: demo.kind, ...settings });
console.log(`Source: ${source.name} (${source.id}), in ${demo.folder}`);

const audiences = await call('PUT', `/v1/plugins/databases/${source.id}/audiences`, {
  audiences: demo.audiences.map((audience) => ({ name: audience.name, teamIds: [audienceTeams[audience.name].id], dbRole: audience.dbRole })),
});
await call('PATCH', `/v1/plugins/databases/${source.id}`, { enforcement: demo.enforcement, defaultDbRole: demo.defaultDbRole });
// The first test reads the tables, so the rules can name their columns.
await call('POST', `/v1/plugins/databases/${source.id}/test`);
await call('PATCH', `/v1/plugins/databases/${source.id}/rules`, { columns: demoRules(Object.fromEntries(audiences.map((a) => [a.name, a.id]))) });
const { check } = await call('POST', `/v1/plugins/databases/${source.id}/test`);
console.log(`Connection test: ${check.status}. ${check.message}`);
for (const line of [...check.problems, ...check.warnings]) console.log(`  ${line}`);
console.log('');
console.log('Try it, as yourself (your audience is the first whose team you are in):');
console.log(`  curl -s ${api}/v1/plugins/databases/${source.id}/query -H "Authorization: Bearer $OTTERFLO_API_KEY" \\`);
console.log(`    -H 'content-type: application/json' -d '{"sql": "SELECT id, first_name, email FROM contacts ORDER BY id LIMIT 3"}'`);
