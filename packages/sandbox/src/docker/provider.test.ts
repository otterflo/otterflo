import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeDocker } from '../testing/fake-docker.js';
import { DockerSandboxProvider, SANDBOX_LABEL } from './provider.js';

let docker: FakeDocker;
let provider: DockerSandboxProvider;

beforeEach(async () => {
  docker = new FakeDocker();
  await docker.listen();
  provider = new DockerSandboxProvider({ socketPath: docker.socketPath, image: 'otterflo-sandbox:test', egressNetwork: 'test-egress' });
});

afterEach(async () => {
  await docker.close();
});

describe('DockerSandboxProvider.create', () => {
  it('creates a locked-down container with limits, labels and published ports', async () => {
    const sandbox = await provider.create({
      network: 'egress',
      ports: [4096],
      env: { LANG: 'C.UTF-8' },
      limits: { memoryMb: 1024 },
      labels: { 'dev.otterflo.run': 'run-1' },
      workdir: '/workspace/project',
    });
    const container = docker.container();
    expect(container.name).toMatch(/^otterflo-sandbox-/);
    const host = container.body.HostConfig as Record<string, unknown>;
    expect(host).toMatchObject({
      NetworkMode: 'test-egress',
      Memory: 1024 * 1024 * 1024,
      MemorySwap: 1024 * 1024 * 1024,
      NanoCpus: 2e9,
      PidsLimit: 512,
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges:true'],
      PortBindings: { '4096/tcp': [{ HostIp: '127.0.0.1', HostPort: '' }] },
    });
    expect(container.body.Env).toEqual(['LANG=C.UTF-8']);
    expect(container.body.Labels).toMatchObject({ 'dev.otterflo.run': 'run-1', [SANDBOX_LABEL]: '1' });
    expect(container.running).toBe(true);
    expect(sandbox.workdir).toBe('/workspace/project');
    expect(await sandbox.endpoint(4096)).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it('creates the egress network once, with traffic between sandboxes off', async () => {
    await provider.create({});
    await provider.create({});
    expect(docker.networks.get('test-egress')).toMatchObject({
      Driver: 'bridge',
      Options: { 'com.docker.network.bridge.enable_icc': 'false' },
    });
    expect(docker.requests.filter((request) => request.path === '/networks/create')).toHaveLength(1);
  });

  it('uses no network at all for network "none", and refuses ports there', async () => {
    const sandbox = await provider.create({ network: 'none' });
    expect((docker.container().body.HostConfig as Record<string, unknown>).NetworkMode).toBe('none');
    await expect(sandbox.endpoint(4096)).rejects.toMatchObject({ code: 'no_network' });
    await expect(provider.create({ network: 'none', ports: [4096] })).rejects.toMatchObject({ code: 'no_network' });
  });

  it('puts "internal" sandboxes on the internal network only, and reaches their ports through it', async () => {
    docker.networks.set('test-internal', { Name: 'test-internal', Internal: true });
    const shared = new DockerSandboxProvider({
      socketPath: docker.socketPath,
      image: 'otterflo-sandbox:test',
      egressNetwork: 'test-egress',
      internalNetwork: 'test-internal',
      endpointNetwork: 'test-internal',
    });
    const sandbox = await shared.create({ network: 'internal', ports: [4096] });
    const host = docker.container().body.HostConfig as Record<string, unknown>;
    expect(host.NetworkMode).toBe('test-internal');
    // Nothing is published on the Docker host: the worker shares the network.
    expect(host.PortBindings).toEqual({});
    expect(await sandbox.endpoint(4096)).toMatch(/^http:\/\/10\.89\.0\.\d+:4096$/);
    // The internal network is never created here.
    expect(docker.requests.some((request) => request.path === '/networks/create')).toBe(false);
  });

  it('joins "egress" sandboxes to the internal network too, before they start', async () => {
    docker.networks.set('test-internal', { Name: 'test-internal', Internal: true });
    const shared = new DockerSandboxProvider({
      socketPath: docker.socketPath,
      image: 'otterflo-sandbox:test',
      egressNetwork: 'test-egress',
      internalNetwork: 'test-internal',
      extraHosts: ['host.docker.internal:host-gateway'],
    });
    await shared.create({ network: 'egress' });
    const container = docker.container();
    expect((container.body.HostConfig as Record<string, unknown>).NetworkMode).toBe('test-egress');
    expect((container.body.HostConfig as Record<string, unknown>).ExtraHosts).toEqual(['host.docker.internal:host-gateway']);
    expect(container.connected).toEqual(['test-internal']);
    const connectAt = docker.requests.findIndex((request) => request.path === '/networks/test-internal/connect');
    const startAt = docker.requests.findIndex((request) => /\/containers\/[^/]+\/start$/.test(request.path));
    expect(connectAt).toBeGreaterThan(-1);
    expect(connectAt).toBeLessThan(startAt);
  });

  it('says plainly when the internal network is missing or not set', async () => {
    await expect(provider.create({ network: 'internal' })).rejects.toMatchObject({ code: 'no_network', message: expect.stringMatching(/no internal sandbox network/) });
    const missing = new DockerSandboxProvider({ socketPath: docker.socketPath, image: 'otterflo-sandbox:test', internalNetwork: 'nope' });
    await expect(missing.create({ network: 'internal' })).rejects.toMatchObject({ code: 'no_network', message: expect.stringMatching(/nope does not exist/) });
    const unreachable = new DockerSandboxProvider({ socketPath: docker.socketPath, image: 'otterflo-sandbox:test', internalNetwork: 'nope' });
    await expect(unreachable.create({ network: 'internal', ports: [4096] })).rejects.toMatchObject({ message: expect.stringMatching(/endpointNetwork/) });
    expect(docker.containers.size).toBe(0);
  });

  it('tells whether an image is on the machine', async () => {
    expect(await provider.hasImage('otterflo-sandbox:test')).toBe(true);
    expect(await provider.hasImage('otterflo-sandbox:opencode-9.9.9')).toBe(false);
  });

  it('pulls a missing image, and says how to build ours when it cannot', async () => {
    docker.pullable.add('busybox:1.37.0');
    await provider.create({ image: 'busybox:1.37.0' });
    expect(docker.requests.some((request) => request.path.startsWith('/images/create?fromImage=busybox&tag=1.37.0'))).toBe(true);
    await expect(provider.create({ image: 'otterflo-sandbox:opencode-9.9.9' })).rejects.toMatchObject({
      code: 'image_missing',
      message: expect.stringContaining('pnpm --filter @otterflo/sandbox build:image'),
    });
  });

  it('removes the container when it fails to start up', async () => {
    docker.onExec = () => ({ exitCode: 1, stderr: 'mkdir: permission denied' });
    await expect(provider.create({ workdir: '/root/nope' })).rejects.toThrow(/could not create its workdir/);
    expect(docker.containers.size).toBe(0);
  });
});

describe('DockerSandbox', () => {
  it('runs commands with cwd, env and stdin, and returns both streams and the exit code', async () => {
    const sandbox = await provider.create({});
    docker.onExec = (exec) =>
      exec.Cmd[0] === 'cat'
        ? { stdout: `${exec.WorkingDir} ${exec.Env.join(',')} ${exec.stdin.toString()}`, stderr: 'warn', exitCode: 3 }
        : undefined;
    const result = await sandbox.exec(['cat'], { cwd: '/tmp', env: { NAME: 'Priya' }, stdin: 'from stdin' });
    expect(result).toEqual({ exitCode: 3, stdout: '/tmp NAME=Priya from stdin', stderr: 'warn' });
  });

  it('wraps commands with a timeout in seconds', async () => {
    const sandbox = await provider.create({});
    let cmd: string[] = [];
    docker.onExec = (exec) => {
      cmd = exec.Cmd;
      return { exitCode: 124 };
    };
    const result = await sandbox.exec(['sleep', '60'], { timeoutMs: 1500 });
    expect(cmd).toEqual(['timeout', '-k', '5', '2', 'sleep', '60']);
    expect(result.exitCode).toBe(124);
    expect(result.stderr).toMatch(/Stopped after 2 seconds/);
  });

  it('writes files through an archive, owned by the sandbox user or by root when read-only', async () => {
    const sandbox = await provider.create({});
    await sandbox.writeFiles([
      { path: 'docs/plan.md', content: '# Plan' },
      { path: '/etc/otterflo/opencode.json', content: '{}', readOnly: true },
    ]);
    const files = docker.container().files;
    expect(files.get('/workspace/docs/plan.md')).toMatchObject({ uid: 1000, gid: 1000, mode: 0o644 });
    expect(files.get('/etc/otterflo/opencode.json')).toMatchObject({ uid: 0, gid: 1000, mode: 0o640 });
    const mkdir = [...docker.execs.values()].find((exec) => exec.Cmd[0] === 'mkdir');
    expect(mkdir?.Cmd).toEqual(['mkdir', '-p', '--', '/workspace/docs']);
    expect(new TextDecoder().decode(await sandbox.readFile('docs/plan.md'))).toBe('# Plan');
  });

  it('starts a process with open streams, for agents that speak over stdio', async () => {
    const sandbox = await provider.create({});
    docker.onExec = (exec) =>
      exec.Cmd[0] === 'opencode' ? { stdout: `echo: ${exec.stdin.toString()}`, stderr: 'agent log', exitCode: 0 } : undefined;
    const process = await sandbox.spawn(['opencode', 'acp'], { env: { OPENCODE_CONFIG: '/etc/otterflo/opencode.json' } });
    const exec = [...docker.execs.values()].find((item) => item.Cmd[0] === 'opencode');
    expect(exec).toMatchObject({ AttachStdin: true, Env: ['OPENCODE_CONFIG=/etc/otterflo/opencode.json'], WorkingDir: '/workspace' });
    let stdout = '';
    let stderr = '';
    process.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    process.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    process.stdin.write('{"jsonrpc":"2.0"}\n');
    process.stdin.end();
    expect(await process.exit).toBe(0);
    expect(stdout).toBe('echo: {"jsonrpc":"2.0"}\n');
    expect(stderr).toBe('agent log');
  });

  it('reports a missing file as not_found', async () => {
    const sandbox = await provider.create({});
    await expect(sandbox.readFile('nope.txt')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('stops by removing the container, once', async () => {
    const sandbox = await provider.create({});
    await sandbox.stop();
    await sandbox.stop();
    expect(docker.containers.size).toBe(0);
    expect(docker.requests.filter((request) => request.method === 'DELETE')).toHaveLength(1);
    await expect(sandbox.exec(['true'])).rejects.toThrow(/stopped/);
  });
});

describe('DockerSandboxProvider.removeStale', () => {
  it('removes old sandboxes by label', async () => {
    await provider.create({});
    await provider.create({});
    expect(await provider.removeStale(60_000)).toBe(2);
    expect(docker.containers.size).toBe(0);
    expect(docker.requests.find((request) => request.path.startsWith('/containers/json'))?.path).toContain(
      encodeURIComponent(JSON.stringify({ label: [`${SANDBOX_LABEL}=1`] })),
    );
  });
});

describe('DockerSandboxProvider.removeWhere', () => {
  it('removes only the sandboxes with every label given', async () => {
    await provider.create({ labels: { 'dev.otterflo.worker': 'agents-a', 'dev.otterflo.run': 'run-1' } });
    await provider.create({ labels: { 'dev.otterflo.worker': 'agents-a', 'dev.otterflo.run': 'run-2' } });
    await provider.create({ labels: { 'dev.otterflo.worker': 'agents-b', 'dev.otterflo.run': 'run-3' } });
    expect(await provider.removeWhere({ 'dev.otterflo.run': 'run-2' })).toBe(1);
    expect(await provider.removeWhere({ 'dev.otterflo.worker': 'agents-a' })).toBe(1);
    expect([...docker.containers.values()].map((container) => (container.body.Labels as Record<string, string>)['dev.otterflo.run'])).toEqual(['run-3']);
    await expect(provider.removeWhere({})).rejects.toMatchObject({ code: 'invalid' });
  });
});
