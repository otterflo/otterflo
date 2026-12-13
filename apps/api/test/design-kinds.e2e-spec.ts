// CAD models and circuit boards (contracts/design.md, "Kinds"): POST /v1/workspaces/:id/designs and
// the MCP design_create with `kind`, which write design.json and the kind's starter files and never
// run them; no index.html for them; and the artboard tools, which say what to do instead.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DesignIndexService } from '../src/design/services/design-index.service.js';
import { allowKeyWrites, startTestApp, type TestApp } from './setup/test-app.js';

type Json = Record<string, any>;
type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

describe('CAD models and circuit boards (e2e)', () => {
  let t: TestApp;
  let ws: string;
  let alex: Awaited<ReturnType<TestApp['signUp']>>;
  let client: Client;

  const call = (name: string, args: Json) => client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  const json = (result: ToolResult) => {
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    return JSON.parse(result.content[0]!.text);
  };
  const errorOf = (result: ToolResult) => {
    expect(result.isError).toBe(true);
    return result.content[0]!.text;
  };
  const nodeAt = (path: string) => [...t.storage.nodes.values()].find((node) => !node.deleted && t.storage.pathOf(node) === path);
  const stored = (path: string) => nodeAt(path)?.versions.at(-1)?.content.toString('utf8') ?? null;
  /** The files at a folder's top, by name. */
  const namesIn = (path: string) =>
    [...t.storage.nodes.values()]
      .filter((node) => !node.deleted && node.parentId === nodeAt(path)?.id)
      .map((node) => node.name)
      .sort();

  beforeAll(async () => {
    t = await startTestApp();
    alex = await t.signUp('Alex Morgan');
    ws = (await t.createWorkspace(alex.agent, 'Acme')).id;
    await alex.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Hardware', color: 'orange' }).expect(201);
    const key = (await alex.agent.post(`/v1/workspaces/${ws}/api-keys`).send({ name: 'Claude Code' }).expect(201)).body.key;
    await allowKeyWrites(alex.agent, ws);
    client = new Client({ name: 'claude-code', version: '2.1.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${t.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
    json(await call('write_file', { path: '/Hardware/Field sensor/notes.md', content: '# Field sensor\n' }));
  });
  afterAll(async () => {
    await client?.close().catch(() => undefined);
    await t?.close();
  });

  describe('POST /v1/workspaces/:id/designs with kind', () => {
    it('makes a CAD model: design.json with its kind, then model.js and params.json, as the caller', async () => {
      const res = await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Hardware/Field sensor', name: 'Bracket', kind: 'cad' }).expect(201);
      const design = '/Hardware/Field sensor/Bracket';
      expect(res.body).toEqual({ nodeId: nodeAt(design)!.id, path: design, kind: 'cad', artboards: [], files: ['design.json', 'model.js', 'params.json'] });
      expect(JSON.parse(stored(`${design}/design.json`)!)).toEqual({ kind: 'cad', units: 'mm' });
      expect(namesIn(design)).toEqual(['design.json', 'model.js', 'params.json']);
      expect(stored(`${design}/model.js`)).toMatch(/export default function model\(\{ cad, params \}\)/);
      expect(nodeAt(`${design}/model.js`)!.versions.at(-1)!.mediaType).toMatch(/^text\/javascript/);
      expect(() => JSON.parse(stored(`${design}/params.json`)!)).not.toThrow();
      expect(nodeAt(`${design}/model.js`)!.updatedBy).toMatchObject({ name: 'Alex Morgan', agent: null });
    });

    it('makes a circuit board: circuit.js and layout.json', async () => {
      const res = await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Hardware/Field sensor', name: 'Sensor board', kind: 'pcb' }).expect(201);
      const design = '/Hardware/Field sensor/Sensor board';
      expect(res.body).toMatchObject({ path: design, kind: 'pcb', artboards: [], files: ['design.json', 'circuit.js', 'layout.json'] });
      expect(JSON.parse(stored(`${design}/design.json`)!)).toEqual({ kind: 'pcb', units: 'mm' });
      expect(JSON.parse(stored(`${design}/layout.json`)!)).toMatchObject({ board: { layers: 2 }, placements: {} });
    });

    it('gives a CAD model or a circuit board no index.html: there are no artboards to show', async () => {
      const design = nodeAt('/Hardware/Field sensor/Bracket')!;
      const refreshed = await t.app.get(DesignIndexService).refresh(ws, design.id, alex.userId);
      expect(refreshed).toMatchObject({ index: null, manifest: null, renamed: [] });
      expect(nodeAt('/Hardware/Field sensor/Bracket/index.html')).toBeUndefined();
      expect(JSON.parse(stored('/Hardware/Field sensor/Bracket/design.json')!)).toEqual({ kind: 'cad', units: 'mm' });
    });

    it('answers an HTML design as kind ui, and 400 for a template with a kind or a kind it doesn’t know', async () => {
      const ui = (await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Hardware', name: 'Spec sheet' }).expect(201)).body;
      expect(ui).toMatchObject({ kind: 'ui', files: [] });
      const templated = await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Hardware', name: 'Case', kind: 'cad', template: 'blank' }).expect(400);
      expect(templated.body.error.message).toMatch(/Templates are for HTML designs/);
      await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Hardware', name: 'Case', kind: 'cam' }).expect(400);
      expect(nodeAt('/Hardware/Case')).toBeUndefined();
      // A name in use is 409, as for any design.
      await alex.agent.post(`/v1/workspaces/${ws}/designs`).send({ folder: '/Hardware/Field sensor', name: 'Bracket', kind: 'pcb' }).expect(409);
    });
  });

  describe('the MCP design tools', () => {
    const path = '/Hardware/Field sensor/Enclosure';

    it('design_create takes kind, and answers the files and the next step', async () => {
      const made = json(await call('design_create', { path, kind: 'cad' }));
      expect(made).toMatchObject({ path, kind: 'cad', files: ['design.json', 'model.js', 'params.json'] });
      expect(made.next).toContain(`otterflo-cad build "${path}" --render iso`);
      expect(JSON.parse(stored(`${path}/design.json`)!)).toEqual({ kind: 'cad', units: 'mm' });
      // Written as the person, by the agent.
      expect(nodeAt(`${path}/model.js`)!.updatedBy).toMatchObject({ name: 'Alex Morgan', agent: { id: 'claude-code', name: 'Claude Code' } });
      expect(errorOf(await call('design_create', { path: '/Hardware/Field sensor/Lid', kind: 'cad', template: 'blank' }))).toMatch(/Templates are for HTML designs/);
    });

    it('design_get_info says what it is; the artboard tools say what to do instead', async () => {
      const info = json(await call('design_get_info', { path }));
      expect(info).toMatchObject({ path, kind: 'cad', files: ['design.json', 'model.js', 'params.json'] });
      const layers = errorOf(await call('design_get_layers', { path, artboard: 'Main' }));
      expect(layers).toMatch(/is a CAD model, not an HTML design/);
      expect(errorOf(await call('design_create_artboard', { path: '/Hardware/Field sensor/Sensor board', name: 'Top', width: 100, height: 100 }))).toMatch(/is a circuit board, not an HTML design: .*otterflo-pcb build/);
      expect(nodeAt('/Hardware/Field sensor/Sensor board/artboards')).toBeUndefined();
    });
  });
});
