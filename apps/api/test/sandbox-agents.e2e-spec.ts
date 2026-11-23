// Coding agents on tasks, for real: the API (in this process), the agent worker (a child process,
// as it runs in production), Docker with the sandbox images, and scripted models on this machine
// behind the worker's model proxy. It covers the approval cards (the shell, which the worker asks
// about, and write_file, which the MCP server holds), the files saved back, and the task reaching
// In review. OpenCode runs against an OpenAI-style script; Claude Code, when its image is here,
// against an Anthropic-style one. No model provider is called, ever.
//
// Opt in: OTTERFLO_SANDBOX_E2E=1 pnpm --filter @otterflo/api test:e2e
// Needs Docker Desktop or OrbStack (sandboxes reach this machine as host.docker.internal) and the
// images: make sandbox-image (and make sandbox-image-claude-code). Containers are named
// otterflo-sandbox-* and are removed with their run.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SANDBOX_IMAGE } from '@otterflo/sandbox';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventually, startTestApp, type TestApp } from './setup/test-app.js';
import { E2E_DATABASE_URL, E2E_REDIS_URL } from './setup/test-env.js';

const OPENCODE_IMAGE = DEFAULT_SANDBOX_IMAGE;
const CLAUDE_IMAGE = 'otterflo-sandbox:claude-code-0.109.1';
const AGENTS_TOKEN = 'e2e-agents-service-token';
const CONSUMER = 'agents-docker-e2e';
const EGRESS = 'otterflo-sandbox-e2e-api-egress';
const FOLDER = '/Marketing/Spring launch';
const NOTES = `${FOLDER}/notes-from-the-agent.md`;
const repo = fileURLToPath(new URL('../../../', import.meta.url));

function dockerHas(image: string): boolean {
  try {
    execFileSync('docker', ['image', 'inspect', image], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const enabled = process.env.OTTERFLO_SANDBOX_E2E === '1' && dockerHas(OPENCODE_IMAGE);
const withClaude = enabled && dockerHas(CLAUDE_IMAGE);
if (enabled) process.env.AGENTS_SERVICE_TOKEN = AGENTS_TOKEN;

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

describe.skipIf(!enabled)('coding agents on tasks, in real sandboxes (opt in)', () => {
  let t: TestApp;
  let redis: Redis;
  const processes: ChildProcess[] = [];
  let worker: ChildProcess | undefined;
  let openaiPort = 0;
  let output = '';

  const child = (args: string[], env: Record<string, string>, cwd = repo) => {
    const started = spawn('node', args, { cwd, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    started.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
    started.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
    processes.push(started);
    return started;
  };

  beforeAll(async () => {
    t = await startTestApp();
    redis = new Redis(E2E_REDIS_URL);
    const apiPort = Number(new URL(t.url).port);
    openaiPort = await freePort();
    const anthropicPort = await freePort();
    const proxyPort = await freePort();

    const script = { SCRIPTED_HOST: '127.0.0.1', SCRIPTED_WRITE: NOTES };
    child([`${repo}packages/sandbox/test/fixtures/scripted-model.mjs`], { ...script, SCRIPTED_PORT: String(openaiPort), SCRIPTED_MCP_PORT: '0' });
    child([`${repo}packages/sandbox/test/fixtures/scripted-anthropic.mjs`], { ...script, SCRIPTED_PORT: String(anthropicPort), SCRIPTED_LOG: '' });

    // This worker takes only the runs queued from now on, not runs other suites left in the stream.
    try {
      await redis.xgroup('CREATE', 'otterflo:runs', 'agents', '$', 'MKSTREAM');
    } catch {
      await redis.xgroup('SETID', 'otterflo:runs', 'agents', '$');
    }
    const linux = process.platform === 'linux';
    worker = child(
      [`${repo}apps/agents/node_modules/tsx/dist/cli.mjs`, `${repo}apps/agents/src/main.ts`],
      {
        NODE_OPTIONS: '--conditions=@otterflo/source',
        NODE_ENV: 'test',
        ...(process.env.DOCKER_HOST ? { DOCKER_HOST: process.env.DOCKER_HOST } : {}),
        API_INTERNAL_URL: t.url,
        AGENTS_SERVICE_TOKEN: AGENTS_TOKEN,
        REDIS_URL: E2E_REDIS_URL,
        DATABASE_URL: E2E_DATABASE_URL,
        AGENTS_CONSUMER: CONSUMER,
        // No development keys: the only models are the scripted ones.
        ANTHROPIC_API_KEY: '',
        OPENAI_API_KEY: '',
        SANDBOX_PROVIDER: 'docker',
        // No network per sandbox here, so the worker needs the explicit opt-in to the egress network.
        SANDBOX_EGRESS: 'true',
        SANDBOX_EGRESS_NETWORK: EGRESS,
        // Sandboxes reach this machine's API and the worker's proxy as host.docker.internal. With
        // no gateway in between, they use the MCP server's internal path: the public /mcp refuses them.
        SANDBOX_MCP_URL: `http://host.docker.internal:${apiPort}/internal/mcp`,
        ...(linux ? { SANDBOX_EXTRA_HOSTS: 'host.docker.internal:host-gateway' } : {}),
        MODEL_PROXY_HOST: linux ? '0.0.0.0' : '127.0.0.1',
        MODEL_PROXY_PORT: String(proxyPort),
        MODEL_PROXY_URL: `http://host.docker.internal:${proxyPort}`,
        // Anthropic calls go to the scripted model, never to Anthropic.
        MODEL_PROXY_ANTHROPIC_URL: `http://127.0.0.1:${anthropicPort}`,
      },
      `${repo}apps/agents`,
    );
    await eventually(async () => {
      const report = await redis.hgetall('otterflo:agents:available');
      return Number(report[`opencode|${CONSUMER}`]) > Date.now() ? true : undefined;
    }, 60_000).catch((error: unknown) => {
      throw new Error(`The worker did not report OpenCode: ${String(error)}\n${output.slice(-3000)}`);
    });
  }, 120_000);

  afterAll(async () => {
    if (worker && worker.exitCode === null) {
      const exited = new Promise((resolve) => worker!.once('exit', resolve));
      worker.kill('SIGTERM');
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 20_000))]);
    }
    for (const started of processes) if (started.exitCode === null) started.kill('SIGTERM');
    try {
      execFileSync('docker', ['network', 'rm', EGRESS], { stdio: 'ignore' });
    } catch {
      // Not there.
    }
    redis?.disconnect();
    await t?.close();
  }, 60_000);

  /** Signs a person up, gives them a project with a task, and starts the agent on it. Answers every card. */
  async function runOnTask(agent: string, provider: Record<string, unknown>, model: { provider: string; id: string }) {
    const priya = await t.signUp('Priya Shah');
    const ws = (await t.createWorkspace(priya.agent, 'Northwind')).id;
    const team = (await priya.agent.post(`/v1/workspaces/${ws}/teams`).send({ name: 'Marketing', color: 'violet' }).expect(201)).body;
    const project = (await priya.agent.post(`/v1/workspaces/${ws}/projects`).send({ teamId: team.id, name: 'Spring launch' }).expect(201)).body;
    const taskId = (await priya.agent.post(`/v1/workspaces/${ws}/tasks`).send({ teamId: team.id, projectId: project.id, title: 'Say hello' }).expect(201)).body
      .id as string;
    await priya.agent.post(`/v1/workspaces/${ws}/model-providers`).send(provider).expect(201);

    const agents = (await priya.agent.get(`/v1/workspaces/${ws}/agent-settings`).expect(200)).body.agents;
    expect(agents.find((item: { id: string }) => item.id === agent).enabled).toBe(true);
    const created = (await priya.agent.post(`/v1/tasks/${taskId}/runs?workspaceId=${ws}`).send({ agent, model }).expect(201)).body;
    expect(created).toMatchObject({ agent: { id: agent }, sandbox: { kind: 'docker' } });
    const task = async () => (await priya.agent.get(`/v1/tasks/${taskId}?workspaceId=${ws}`).expect(200)).body;
    expect(await task()).toMatchObject({ status: 'in_progress', assignee: { type: 'agent', id: agent } });

    // Answer the approval cards as they come.
    const answered: string[] = [];
    let run: Record<string, any> = {};
    const deadline = Date.now() + 150_000;
    while (Date.now() < deadline) {
      for (const card of (await priya.agent.get(`/v1/workspaces/${ws}/approvals?status=pending`).expect(200)).body) {
        // Both expire if nobody answers: the shell's in the worker, write_file's in the MCP server.
        answered.push(`${card.tool}${card.expiresAt ? ' (expires)' : ''}`);
        await priya.agent.post(`/v1/approvals/${card.id}`).send({ decision: 'allow_once' }).expect(200);
      }
      run = (await priya.agent.get(`/v1/runs/${created.id}`).expect(200)).body;
      if (['finished', 'failed', 'stopped'].includes(run.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (run.status !== 'finished') throw new Error(`The run ended ${run.status}: ${run.error ?? run.summary}\n${output.slice(-4000)}`);
    await eventually(async () => ((await task()).status === 'in_review' ? true : undefined));
    const fileAt = (path: string) => [...t.storage.nodes.values()].find((node) => node.workspaceId === ws && !node.deleted && t.storage.pathOf(node) === path);
    return { priya, run, answered, task: await task(), fileAt };
  }

  it('runs OpenCode on a task: approval cards, files saved back, In review', async () => {
    const { priya, run, answered, task, fileAt } = await runOnTask(
      'opencode',
      { provider: 'openai-compatible', label: 'Scripted', baseUrl: `http://127.0.0.1:${openaiPort}/v1`, models: ['scripted-model'] },
      { provider: 'openai-compatible', id: 'scripted-model' },
    );
    expect(answered).toEqual(['shell (expires)', 'write_file (expires)']);
    expect(run).toMatchObject({
      summary: 'All done. I wrote hello.txt and saved the notes.',
      changedFiles: [`${FOLDER}/hello.txt`],
      conflicts: [],
      // Three model calls of 1,200 input tokens each, counted by the model proxy. The scripted model has no price.
      usage: { inputTokens: 3600, outputTokens: 120, costCents: null },
    });
    // The file the agent wrote in its sandbox, saved back as "OpenCode for Priya Shah"; and the one it saved through MCP.
    const hello = fileAt(`${FOLDER}/hello.txt`);
    expect(hello?.versions.at(-1)?.content.toString('utf8')).toBe('hello from the sandbox\n');
    expect(hello?.versions.at(-1)?.createdBy).toEqual({ userId: priya.userId, name: 'Priya Shah', agent: { id: 'opencode', name: 'OpenCode' } });
    expect(fileAt(NOTES)?.versions.at(-1)?.content.toString('utf8')).toBe('Notes from the sandbox.\n');
    // Done: In review, and back with the person who started it.
    expect(task.assignee).toMatchObject({ type: 'user', id: priya.userId });
    // The sandbox went with the run.
    expect(execFileSync('docker', ['ps', '-aq', '--filter', `label=dev.otterflo.run=${run.id}`]).toString().trim()).toBe('');
  }, 180_000);

  it.skipIf(!withClaude)('runs Claude Code on a task the same way, through the Anthropic API of the proxy', async () => {
    const { priya, run, answered, task, fileAt } = await runOnTask(
      'claude-code',
      // The proxy injects this key into calls to the scripted model; it never reaches Anthropic.
      { provider: 'anthropic', apiKey: 'sk-ant-scripted-not-a-real-key' },
      { provider: 'anthropic', id: 'claude-opus-5-5' },
    );
    expect(answered).toEqual(['shell (expires)', 'write_file (expires)']);
    expect(run).toMatchObject({ summary: 'All done. I wrote hello.txt and saved the notes.', changedFiles: [`${FOLDER}/hello.txt`] });
    // Counted by the proxy and priced with the worker's table: claude-opus-5-5 has a price.
    expect(run.usage.inputTokens).toBeGreaterThan(0);
    expect(run.usage.costCents).toBeGreaterThan(0);
    expect(fileAt(`${FOLDER}/hello.txt`)?.versions.at(-1)?.createdBy).toEqual({
      userId: priya.userId,
      name: 'Priya Shah',
      agent: { id: 'claude-code', name: 'Claude Code' },
    });
    expect(fileAt(NOTES)?.versions.at(-1)?.content.toString('utf8')).toBe('Notes from the sandbox.\n');
    expect(task.assignee).toMatchObject({ type: 'user', id: priya.userId });
  }, 180_000);
});
