import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeDocker } from '../../testing/fake-docker.js';
import { type DockerSandbox, DockerSandboxProvider, imageTarget, RUN_NETWORK_LABEL, SANDBOX_LABEL, subnetPool } from '../provider.js';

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

  describe('with a network per sandbox', () => {
    const runNetworks = {
      attach: [
        { container: 'otterflo-mcp-gateway-1', alias: 'mcp.otterflo.internal' },
        { container: 'otterflo-agents-1', alias: 'models.otterflo.internal' },
      ],
      worker: 'otterflo-agents-1',
      subnets: '10.213.0.0/16',
    };
    const perRun = () => new DockerSandboxProvider({ socketPath: docker.socketPath, image: 'otterflo-sandbox:test', egressNetwork: 'test-egress', runNetworks });
    beforeEach(() => {
      docker.externals.add('otterflo-mcp-gateway-1');
      docker.externals.add('otterflo-agents-1');
    });

    it('gives each sandbox an internal network of its own, with the gateway and the worker on it', async () => {
      const provider = perRun();
      const sandbox = await provider.create({ network: 'internal', ports: [4096], labels: { 'dev.otterflo.run': 'run-1' } });
      const container = docker.container();
      const host = container.body.HostConfig as Record<string, unknown>;
      // The network is named like the sandbox.
      expect(host.NetworkMode).toBe(container.name);
      const network = docker.networks.get(container.name)!;
      expect(network).toMatchObject({
        Internal: true,
        Labels: { 'dev.otterflo.run': 'run-1', [SANDBOX_LABEL]: '1', [RUN_NETWORK_LABEL]: '1' },
      });
      const subnet = (network.IPAM as { Config: { Subnet: string }[] }).Config[0]!.Subnet;
      expect(subnet).toMatch(/^10\.213\.\d+\.\d+\/28$/);
      expect(Object.fromEntries(docker.endpoints.get(container.name)!)).toEqual({
        'otterflo-mcp-gateway-1': ['mcp.otterflo.internal'],
        'otterflo-agents-1': ['models.otterflo.internal'],
        [container.id]: [],
      });
      // Nothing is published on the Docker host: the worker reaches the sandbox on its network.
      expect(host.PortBindings).toEqual({});
      expect(await sandbox.endpoint(4096)).toMatch(/^http:\/\/10\.89\.0\.\d+:4096$/);

      // Another sandbox gets another network, so the two can't reach each other.
      await provider.create({ network: 'internal' });
      const names = [...docker.containers.values()].map((item) => (item.body.HostConfig as Record<string, unknown>).NetworkMode);
      expect(new Set(names).size).toBe(2);

      // Stopping a sandbox removes its network, after taking the gateway and the worker off it.
      await sandbox.stop();
      expect(docker.networks.has(container.name)).toBe(false);
      expect(docker.networks.size).toBe(1);
    });

    it('joins an egress sandbox to its own network too, before it starts', async () => {
      await perRun().create({ network: 'egress' });
      const container = docker.container();
      expect((container.body.HostConfig as Record<string, unknown>).NetworkMode).toBe('test-egress');
      expect(container.connected).toEqual([container.name]);
      // The gateway and the worker join first; the sandbox joins last, before it starts.
      const connectAt = docker.requests.findLastIndex((request) => request.path === `/networks/${container.name}/connect`);
      const startAt = docker.requests.findIndex((request) => /\/containers\/[^/]+\/start$/.test(request.path));
      expect(connectAt).toBeGreaterThan(-1);
      expect(connectAt).toBeLessThan(startAt);
    });

    it('tries another subnet when one is taken', async () => {
      docker.networks.set('someone-else', { Name: 'someone-else', IPAM: { Config: [{ Subnet: '10.213.0.0/28' }] } });
      const provider = new DockerSandboxProvider({ socketPath: docker.socketPath, image: 'otterflo-sandbox:test', runNetworks: { ...runNetworks, subnets: '10.213.0.0/27' } });
      await provider.create({ network: 'internal' });
      const network = docker.networks.get(docker.container().name)!;
      expect((network.IPAM as { Config: { Subnet: string }[] }).Config[0]!.Subnet).toBe('10.213.0.16/28');
      expect(subnetPool('10.213.0.0/28').pick()).toBe('10.213.0.0/28');
      expect(() => subnetPool('10.213.0.0/29')).toThrow(/not an IPv4 range/);
    });

    it('says plainly when the gateway is not running, and leaves nothing behind', async () => {
      docker.externals.delete('otterflo-mcp-gateway-1');
      await expect(perRun().create({ network: 'internal' })).rejects.toMatchObject({
        code: 'no_network',
        message: expect.stringMatching(/Could not attach otterflo-mcp-gateway-1 to the sandbox network \(it is not running\)/),
      });
      expect(docker.containers.size).toBe(0);
      expect(docker.networks.size).toBe(0);
    });

    it('leaves a kept sandbox and its network to the clean-ups until its time is up, then removes them', async () => {
      const provider = perRun();
      const kept = (await provider.create({ network: 'internal', labels: { 'dev.otterflo.worker': 'agents-a' } })) as DockerSandbox;
      const other = (await provider.create({ network: 'internal', labels: { 'dev.otterflo.worker': 'agents-a' } })) as DockerSandbox;
      await kept.keep(new Date(Date.now() + 60_000));
      expect(docker.containers.get(kept.id)!.name).toMatch(new RegExp(`^${kept.name}-kept-\\d+$`));
      // Only kept sandboxes whose time is up: neither goes.
      expect(await provider.removeExpiredKept()).toBe(0);
      expect(docker.containers.size).toBe(2);
      // A worker that starts again removes what it left behind, but not what it kept.
      expect(await provider.removeWhere({ 'dev.otterflo.worker': 'agents-a' })).toBe(1);
      expect(await provider.removeStale(0)).toBe(0);
      expect([...docker.containers.keys()]).toEqual([kept.id]);
      expect(docker.networks.has(kept.name)).toBe(true);
      expect(docker.networks.has(other.name)).toBe(false);
      // Its time is up: the next sweep removes it, with its network.
      await kept.keep(new Date(Date.now() - 1));
      expect(await provider.removeExpiredKept()).toBe(1);
      expect(docker.containers.size).toBe(0);
      expect(docker.networks.has(kept.name)).toBe(false);
      // Stopping it now finds nothing left to remove.
      await kept.stop();
    });

    it('removes the networks with the sandboxes a worker left behind', async () => {
      const provider = perRun();
      await provider.create({ network: 'internal', labels: { 'dev.otterflo.worker': 'agents-a' } });
      await provider.create({ network: 'egress', labels: { 'dev.otterflo.worker': 'agents-b' } });
      expect(await provider.removeWhere({ 'dev.otterflo.worker': 'agents-a' })).toBe(1);
      // agents-b's network and the shared egress network stay.
      expect([...docker.networks.keys()].sort()).toEqual([docker.container().name, 'test-egress'].sort());
    });
  });

  it('offers "internal" only with a network per sandbox', async () => {
    await expect(provider.create({ network: 'internal' })).rejects.toMatchObject({ code: 'no_network', message: expect.stringMatching(/no internal sandbox network/) });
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
      message: expect.stringContaining('Build it from the repository root with `make sandbox-image`.'),
    });
    // Each of our images names its own make target; other images can only be built or pulled.
    await expect(provider.create({ image: 'otterflo-sandbox:claude-code-9.9.9' })).rejects.toMatchObject({
      message: expect.stringContaining('`make sandbox-image-claude-code`'),
    });
    expect(imageTarget('otterflo-sandbox:codex-2.9.0')).toBe('make sandbox-image-codex');
    expect(imageTarget('registry.example.com/agents:1')).toBeNull();
  });

  it('limits the disk: every folder the sandbox user can write is a tmpfs volume of its own, removed with the sandbox', async () => {
    await provider.create({ labels: { 'dev.otterflo.run': 'run-1' } });
    const host = docker.container().body.HostConfig as { Mounts?: unknown[]; Tmpfs?: unknown };
    // Not HostConfig.Tmpfs: Docker's archive API can't reach those, and files go in and out through it.
    expect(host.Tmpfs).toBeUndefined();
    const volume = (target: string, o: string) => ({
      Type: 'volume',
      Target: target,
      VolumeOptions: { Labels: { 'dev.otterflo.run': 'run-1', [SANDBOX_LABEL]: '1' }, DriverConfig: { Name: 'local', Options: { type: 'tmpfs', device: 'tmpfs', o } } },
    });
    // The home and /var/tmp were left on the container's own layer, with no limit.
    expect(host.Mounts).toEqual([
      volume('/workspace', 'size=1024m,uid=1000,gid=1000,mode=0755'),
      volume('/home/agent', 'size=512m,uid=1000,gid=1000,mode=0700'),
      volume('/tmp', 'size=512m,mode=1777'),
      volume('/var/tmp', 'size=128m,mode=1777'),
      volume('/run/lock', 'size=1m,mode=1777'),
    ]);
    // A provider can set other sizes, or leave the image's folders as they are.
    await docker.close();
    docker = new FakeDocker();
    await docker.listen();
    await new DockerSandboxProvider({ socketPath: docker.socketPath, image: 'otterflo-sandbox:test', disk: { workspaceMb: 4096, tmpMb: 256 } }).create({});
    expect(JSON.stringify((docker.container().body.HostConfig as { Mounts: unknown }).Mounts)).toContain('size=4096m');
    await docker.close();
    docker = new FakeDocker();
    await docker.listen();
    await new DockerSandboxProvider({ socketPath: docker.socketPath, image: 'otterflo-sandbox:test', disk: false }).create({});
    expect((docker.container().body.HostConfig as { Mounts?: unknown }).Mounts).toBeUndefined();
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

  it('says when a command printed more than it keeps', async () => {
    const small = new DockerSandboxProvider({ socketPath: docker.socketPath, image: 'otterflo-sandbox:test', maxOutputBytes: 10 });
    const sandbox = await small.create({});
    docker.onExec = (exec) => (exec.Cmd[0] === 'find' ? { stdout: 'x'.repeat(100) } : undefined);
    const result = await sandbox.exec(['find', '.']);
    expect(result).toMatchObject({ stdout: 'x'.repeat(10), truncated: true });
    expect(result.stderr).toMatch(/Output was cut at 10 bytes/);
    docker.onExec = () => undefined;
    expect(await sandbox.exec(['true'])).not.toHaveProperty('truncated');
  });

  it('stops reading a file larger than the limit', async () => {
    const sandbox = await provider.create({});
    await sandbox.writeFiles([{ path: 'big.bin', content: new Uint8Array(300_000) }]);
    await expect(sandbox.readFile('big.bin', { maxBytes: 100_000 })).rejects.toMatchObject({ code: 'too_large', message: '/workspace/big.bin is larger than 98 KiB.' });
    await expect(sandbox.readFile('big.bin', { maxBytes: 290_000 })).rejects.toMatchObject({ code: 'too_large' });
    expect((await sandbox.readFile('big.bin', { maxBytes: 300_000 })).length).toBe(300_000);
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
