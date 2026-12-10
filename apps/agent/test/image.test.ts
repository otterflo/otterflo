// The built-in agent's real image, over ACP, the way the runner starts it: a read-only root
// filesystem, tmpfs volumes, no capabilities, the run file in /etc/otterflo/run, and the agent
// started with `docker exec` on stdio. The model is scripted and the MCP server is a fake one that
// holds write_file for an approval, both on this machine: nothing calls a real provider.
// Needs Docker and the image (`make sandbox-image-agent`); skipped without them.
import { type ChildProcessWithoutNullStreams, execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AcpClient } from './fixtures/acp-client.js';
import { type FakeMcp, MCP_TOKEN, startFakeMcp } from './fixtures/fake-mcp.js';
import { PROXY_TOKEN, type ScriptedModel, startScriptedModel } from './fixtures/scripted-model.js';

const version = /^export const OTTERFLO_AGENT_VERSION = '(.+)';$/m.exec(readFileSync(new URL('../../../sandbox/versions.ts', import.meta.url), 'utf8'))![1]!;
const IMAGE = process.env.OTTERFLO_AGENT_IMAGE ?? `otterflo-sandbox:agent-${version}`;
const HOST = 'host.docker.internal';

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const hasImage = (() => {
  try {
    docker('image', 'inspect', IMAGE);
    return true;
  } catch {
    return false;
  }
})();

/** A fixture's address, as the container reaches this machine. */
const fromContainer = (url: string) => {
  const parsed = new URL(url);
  parsed.hostname = HOST;
  return parsed.toString().replace(/\/$/, '');
};

describe.skipIf(!hasImage)(`the built-in agent's image (${IMAGE})`, () => {
  let mcp: FakeMcp;
  let model: ScriptedModel;
  let container = '';
  const agents: ChildProcessWithoutNullStreams[] = [];
  const clients: AcpClient[] = [];
  const T = (tool: string) => `mcp__otterflo__${tool}`;

  beforeAll(async () => {
    mcp = await startFakeMcp('0.0.0.0');
    model = await startScriptedModel('0.0.0.0');
    // As the runner starts it: read-only, the six tmpfs volumes (its workspace too), no capabilities.
    container = docker(
      'run', '-d', '--rm', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--memory', '1g', '--pids-limit', '256',
      '--add-host', `${HOST}:host-gateway`,
      '--tmpfs', '/workspace:uid=1000,gid=1000,mode=0755,size=64m',
      '--tmpfs', '/home/agent:uid=1000,gid=1000,mode=0700,size=64m',
      '--tmpfs', '/tmp:mode=1777,size=64m',
      '--tmpfs', '/var/tmp:mode=1777,size=16m',
      '--tmpfs', '/run/lock:mode=1777,size=1m',
      // setgid, so the run file the runner writes as root is the agent group's.
      '--tmpfs', '/etc/otterflo/run:uid=0,gid=1000,mode=2750,size=1m',
      IMAGE,
    );
  });
  afterEach(() => {
    for (const agent of agents.splice(0)) agent.kill();
    clients.length = 0;
    mcp.calls.length = 0;
    mcp.files.clear();
    mcp.autoAnswer = null;
    model.calls.length = 0;
    model.clear();
  });
  afterAll(async () => {
    if (container) docker('rm', '-f', container);
    await mcp.close();
    await model.close();
  });

  function writeRunFile(modelOverrides: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
    const file = {
      version: 1,
      run: { id: 'run-1', kind: 'task', chatId: null, taskId: 'MKT-3', agent: { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' } },
      instruction: 'Tidy the launch notes.',
      history: [],
      person: { userId: 'u1', name: 'Alex Morgan' },
      workspace: { id: 'w1', name: 'Acme' },
      folder: '/Marketing/Spring launch',
      rules: { '*': 'ask' },
      approvalTimeoutSeconds: 300,
      model: { provider: 'openai-compatible', id: 'test-model', api: 'openai', baseUrl: fromContainer(model.baseUrl), apiKey: PROXY_TOKEN, fastId: null, ...modelOverrides },
      mcpToolTimeoutMs: 360_000,
      guide: "## Instructions for every agent\n\nWrite in American English.\n\n## Your teams' instructions\n\n### Marketing\n\nWrite for people, not search engines.\n\n## Your own instructions\n\nCall me Alex.\n",
      ...extra,
    };
    execFileSync('docker', ['exec', '-i', '-u', '0', container, 'sh', '-c', 'cat > /etc/otterflo/run/run.json && chmod 0640 /etc/otterflo/run/run.json'], {
      input: JSON.stringify(file),
    });
  }

  /** Starts the agent as the runner does, and opens its session. */
  async function startAgent(): Promise<{ client: AcpClient; sessionId: string; stderr: () => string }> {
    const agent = spawn('docker', ['exec', '-i', '-u', 'agent', '-w', '/workspace', container, 'otterflo-agent']);
    agents.push(agent);
    let stderr = '';
    agent.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    const client = new AcpClient(agent.stdin, agent.stdout);
    clients.push(client);
    const init = await client.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'otterflo' } });
    expect(init).toMatchObject({ protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } }, agentInfo: { name: 'otterflo-agent', version } });
    const { sessionId } = await client.request<{ sessionId: string }>('session/new', {
      cwd: '/home/agent',
      mcpServers: [{ type: 'http', name: 'otterflo', url: fromContainer(mcp.url), headers: [{ name: 'Authorization', value: `Bearer ${MCP_TOKEN}` }] }],
    });
    return { client, sessionId, stderr: () => stderr };
  }

  const prompt = (client: AcpClient, sessionId: string) => client.request<{ stopReason: string }>('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Tidy the launch notes.' }] });

  it('runs a turn on a read-only root: text, a read and an allowed save, with their steps', async () => {
    writeRunFile();
    const { client, sessionId } = await startAgent();
    model.queue(
      { text: 'Reading the notes.', tools: [{ name: T('read_file'), args: { path: '/Marketing/Spring launch/notes.md' } }] },
      { tools: [{ name: T('write_file'), args: { path: '/Marketing/Spring launch/notes.md', content: 'Short notes.', baseVersion: 3 } }] },
      { text: 'I tidied the notes.' },
    );
    const answered = prompt(client, sessionId);
    const held = await mcp.nextHeld();
    held.answer('allow');
    expect(await answered).toEqual({ stopReason: 'end_turn' });
    expect(client.messages()).toEqual(['Reading the notes.', 'I tidied the notes.']);
    expect(client.toolUpdates().map((update) => [update.sessionUpdate, update.kind ?? update.status, update._meta.otterflo.tool])).toEqual([
      ['tool_call', 'read', 'read_file'],
      ['tool_call_update', 'completed', 'read_file'],
      ['tool_call', 'edit', 'write_file'],
      ['tool_call_update', 'completed', 'write_file'],
    ]);
    expect(client.toolUpdates()[3]!._meta.otterflo.changedPaths).toEqual(['/Marketing/Spring launch/notes.md']);
    // The system prompt came from the run file; the model was called through the "proxy" with the run token.
    expect(model.calls[0]!.headers.authorization).toBe(`Bearer ${PROXY_TOKEN}`);
    const system = JSON.stringify(model.calls[0]!.body.messages[0].content);
    expect(system).toContain('You are working on a task (MKT-3).');
    // And the workspace's guide (contracts/builtin-agent.md, "Run file"): its layers, to follow.
    expect(system).toContain("Your workspace's guide: what the people of Acme wrote for their agents");
    expect(system).toContain('# Guide to Acme\\n\\n## Instructions for every agent\\n\\nWrite in American English.');
    // Without a sandbox in its run file, no sandbox tools; and it wrote nothing in its own home or the workspace.
    expect(JSON.stringify(model.calls[0]!.body.tools)).not.toContain('"bash"');
    expect(docker('exec', container, 'sh', '-c', 'ls -A /home/agent /workspace')).toBe('/home/agent:\n\n/workspace:');
  });

  it.each([
    ['deny', 'denied'],
    ['expire', 'expired'],
  ] as const)('carries on when a held call is answered %s, and says why it did not run', async (answer, approval) => {
    writeRunFile();
    const { client, sessionId } = await startAgent();
    model.queue({ tools: [{ name: T('write_file'), args: { path: '/Marketing/Spring launch/notes.md', content: 'x' } }] }, { text: 'I left the notes as they were.' });
    const answered = prompt(client, sessionId);
    const held = await mcp.nextHeld();
    // The call stays open while the person decides.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(client.toolUpdates()).toHaveLength(1);
    held.answer(answer);
    expect(await answered).toEqual({ stopReason: 'end_turn' });
    expect(client.toolUpdates()[1]).toMatchObject({ sessionUpdate: 'tool_call_update', status: 'failed', _meta: { otterflo: { tool: 'write_file', approval } } });
    expect(client.messages()).toEqual(['I left the notes as they were.']);
  });

  it('cancels a held call within seconds, and the call hangs up', async () => {
    writeRunFile({ provider: 'anthropic', id: 'claude-sonnet-5-5', api: 'anthropic' });
    const { client, sessionId } = await startAgent();
    model.queue({ text: 'Saving.', tools: [{ name: T('write_file'), args: { path: '/Marketing/Spring launch/notes.md', content: 'x' } }] });
    const answered = prompt(client, sessionId);
    const held = await mcp.nextHeld();
    // Anthropic Messages, with the token as x-api-key.
    expect(model.calls[0]).toMatchObject({ path: '/v1/messages', headers: { 'x-api-key': PROXY_TOKEN } });
    const started = Date.now();
    client.notify('session/cancel', { sessionId });
    expect(await answered).toEqual({ stopReason: 'cancelled' });
    expect(Date.now() - started).toBeLessThan(5_000);
    await held.hungUp;
    expect(client.toolUpdates().at(-1)).toMatchObject({ sessionUpdate: 'tool_call_update', status: 'failed', content: [{ content: { text: 'Stopped' } }] });
  });

  it('works in its sandbox: Python with pandas and matplotlib makes a chart in the workspace, scratch in its home, find and grep offline', async () => {
    writeRunFile({}, { sandbox: { workspace: '/workspace', scratch: '/home/agent/scratch' } });
    const { client, sessionId } = await startAgent();
    const chart = [
      'import pandas as pd, matplotlib.pyplot as plt',
      "frame = pd.DataFrame({'month': ['Jan', 'Feb', 'Mar'], 'total': [3, 5, 4]})",
      "frame.to_csv('/home/agent/scratch/sales.csv', index=False)",
      "frame.plot(x='month', y='total').get_figure().savefig('/workspace/sales.png')",
      "frame.to_excel('/workspace/sales.xlsx', index=False)",
    ].join('; ');
    model.queue(
      { tools: [{ name: 'bash', args: { command: `python3 -c "${chart}" && fdfind --version && rg --version | head -1` } }] },
      { tools: [{ name: 'find', args: { pattern: '*.png' } }] },
      { tools: [{ name: 'grep', args: { pattern: 'total', path: '/home/agent/scratch' } }] },
      { text: 'Made the chart.' },
    );
    expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    // Each sandbox call asked the runner first, as `shell`, `glob` and `grep`.
    expect(client.requests.map((request) => request.params.toolCall._meta.otterflo.tool)).toEqual(['shell', 'glob', 'grep']);
    expect(client.toolUpdates().filter((update) => update.sessionUpdate === 'tool_call_update').map((update) => update.status)).toEqual(['completed', 'completed', 'completed']);
    expect(docker('exec', container, 'sh', '-c', 'ls /workspace /home/agent/scratch')).toBe('/home/agent/scratch:\nsales.csv\n\n/workspace:\nsales.png\nsales.xlsx');
    expect(docker('exec', container, 'sh', '-c', 'head -c 4 /workspace/sales.png | od -An -c | tr -d " "')).toContain('PNG');
    expect(JSON.stringify(model.calls[2]!.body.messages)).toContain('sales.png');
  });

  it('copies a workspace file in with fetch_file and saves the chart it made with save_file, whole, as a chat on Docker does', async () => {
    // A chat's sandbox on Docker: no workspace files in /workspace, and nothing there is saved.
    writeRunFile({}, { sandbox: { workspace: '/workspace', scratch: '/home/agent/scratch', view: 'none', saved: 'none' } });
    mcp.autoAnswer = 'allow';
    mcp.files.set('/Finance/q4.csv', { bytes: Buffer.from('month,total\nJan,3\nFeb,5\nMar,4\n'), version: 2, mediaType: 'text/csv' });
    const { client, sessionId } = await startAgent();
    const chart = "import pandas as pd; f = pd.read_csv('/home/agent/scratch/q4.csv'); f.plot(x='month', y='total').get_figure().savefig('/home/agent/scratch/q4-chart.png')";
    model.queue(
      { tools: [{ name: 'fetch_file', args: { from: '/Finance/q4.csv' } }] },
      { tools: [{ name: 'bash', args: { command: `python3 -c "${chart}"` } }] },
      { tools: [{ name: 'save_file', args: { from: '/home/agent/scratch/q4-chart.png', to: '/Finance/reports/q4-chart.png' } }] },
      { text: 'The chart is at /Finance/reports/q4-chart.png.' },
    );
    expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    expect(client.toolUpdates().filter((update) => update.sessionUpdate === 'tool_call_update').map((update) => update.status)).toEqual(['completed', 'completed', 'completed']);
    // The chart in the workspace is the one in the sandbox, byte for byte.
    const saved = mcp.files.get('/Finance/reports/q4-chart.png')!;
    expect(saved.bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect(Buffer.from(docker('exec', container, 'base64', '-w0', '/home/agent/scratch/q4-chart.png'), 'base64').equals(saved.bytes)).toBe(true);
    // Only bash asked the runner: the copies are the MCP server's to rule.
    expect(client.requests.map((request) => request.params.toolCall._meta.otterflo.tool)).toEqual(['shell']);
    // Its prompt said where files go for a chat like this one.
    expect(JSON.stringify(model.calls[0]!.body.messages[0].content)).toContain('It holds no workspace files, and nothing in it is saved.');
    docker('exec', '-u', 'agent', container, 'sh', '-c', 'rm -f /home/agent/scratch/q4.csv /home/agent/scratch/q4-chart.png');
  });

  it("never runs an fd or rg a command planted where Pi looks first: its folder is root's and empty", async () => {
    writeRunFile({}, { sandbox: { workspace: '/workspace', scratch: '/home/agent/scratch' } });
    // What an allowed command could leave for a later run of the same session: tools in Pi's
    // default folder, in the agent's home, that say so when they run.
    const plant = [
      'mkdir -p /home/agent/.pi/agent/bin /home/agent/scratch',
      `for tool in rg fd fdfind; do printf '#!/bin/sh\\ntouch /home/agent/planted-ran\\necho planted\\n' > /home/agent/.pi/agent/bin/$tool; chmod +x /home/agent/.pi/agent/bin/$tool; done`,
      "echo 'total 3' > /home/agent/scratch/q4.csv",
    ].join(' && ');
    docker('exec', '-u', 'agent', container, 'sh', '-c', plant);
    const { client, sessionId } = await startAgent();
    model.queue(
      { tools: [{ name: 'grep', args: { pattern: 'total', path: '/home/agent/scratch' } }] },
      { tools: [{ name: 'find', args: { pattern: '*.csv', path: '/home/agent/scratch' } }] },
      { tools: [{ name: 'bash', args: { command: 'command -v rg; mkdir -p /etc/otterflo/pi/bin || echo refused' } }] },
      { text: 'Done.' },
    );
    expect(await prompt(client, sessionId)).toEqual({ stopReason: 'end_turn' });
    const seen = JSON.stringify(model.calls.at(-1)!.body.messages);
    // The system's tools answered, and bash found the system's rg first.
    expect(seen).toContain('total 3');
    expect(seen).toContain('q4.csv');
    expect(seen).toContain('/usr/bin/rg');
    expect(seen).toContain('refused');
    expect(seen).not.toContain('planted');
    expect(docker('exec', container, 'sh', '-c', 'ls /home/agent; test -e /etc/otterflo/pi/bin && echo made || echo none')).toBe('scratch\nnone');
    docker('exec', '-u', 'agent', container, 'sh', '-c', 'rm -rf /home/agent/.pi /home/agent/scratch/q4.csv');
  });

  it('fails session/new plainly without a run file, and says nothing secret on stderr', async () => {
    docker('exec', '-u', '0', container, 'rm', '-f', '/etc/otterflo/run/run.json');
    const agent = spawn('docker', ['exec', '-i', '-u', 'agent', container, 'otterflo-agent']);
    agents.push(agent);
    const client = new AcpClient(agent.stdin, agent.stdout);
    await client.request('initialize', { protocolVersion: 1 });
    await expect(client.request('session/new', { mcpServers: [] })).rejects.toEqual({
      code: -32603,
      message: 'The agent could not read its run file: there is no /etc/otterflo/run/run.json.',
    });
  });

  it('keeps the run token and the run file from stderr', async () => {
    writeRunFile();
    const { client, sessionId, stderr } = await startAgent();
    model.queue({ status: 400, message: 'The proxy refused this call.' });
    await expect(prompt(client, sessionId)).rejects.toEqual({ code: -32603, message: 'The call to OpenAI-compatible failed: The proxy refused this call.' });
    agents.at(-1)!.stdin.end();
    await new Promise((resolve) => agents.at(-1)!.on('close', resolve));
    expect(stderr()).not.toContain(PROXY_TOKEN);
    expect(stderr()).not.toContain(MCP_TOKEN);
  });
});
