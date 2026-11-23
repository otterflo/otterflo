// Starts real containers through the Docker socket. Skipped when Docker isn't available.
// Containers are named otterflo-sandbox-test-* and removed by each test; the test network is
// removed at the end.
import { afterAll, describe, expect, it } from 'vitest';
import { DockerEngine, findDockerSocket } from '../src/docker/engine.js';
import { DockerSandboxProvider } from '../src/docker/provider.js';
import { DEFAULT_SANDBOX_IMAGE, OPENCODE_VERSION } from '../src/opencode/version.js';
import type { Sandbox } from '../src/types.js';
import { freezeSandbox } from '../src/workspace/sync.js';

const socketPath = await findDockerSocket();
const engine = socketPath ? new DockerEngine({ socketPath }) : undefined;
const hasSandboxImage = engine ? (await engine.request('GET', `/images/${encodeURIComponent(DEFAULT_SANDBOX_IMAGE)}/json`)).status === 200 : false;
const NETWORK = 'otterflo-sandbox-test-egress';

// BusyBox's own command exits at once, so the test keeps it running like the sandbox images do.
const provider = new DockerSandboxProvider({
  ...(socketPath ? { socketPath } : {}),
  image: 'busybox:1.37.0',
  command: ['sleep', '86400'],
  init: true,
  namePrefix: 'otterflo-sandbox-test-',
  egressNetwork: NETWORK,
  limits: { cpus: 1, memoryMb: 256, pids: 64 },
});

async function withSandbox(options: Parameters<DockerSandboxProvider['create']>[0], body: (sandbox: Sandbox) => Promise<void>, sandboxes = provider) {
  const sandbox = await sandboxes.create(options);
  try {
    await body(sandbox);
  } finally {
    await sandbox.stop();
  }
}

/** Waits until `check` holds, for up to five seconds. */
async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe.skipIf(!engine)('DockerSandboxProvider with real Docker', () => {
  afterAll(async () => {
    await engine?.request('DELETE', `/networks/${NETWORK}`);
  });

  it('runs commands with output, exit codes, env, cwd, stdin and a timeout', async () => {
    await withSandbox({ network: 'none', workdir: '/work' }, async (sandbox) => {
      expect(sandbox.workdir).toBe('/work');
      expect(await sandbox.exec(['sh', '-c', 'echo out; echo err >&2; exit 3'])).toEqual({ exitCode: 3, stdout: 'out\n', stderr: 'err\n' });
      expect((await sandbox.exec(['sh', '-c', 'echo "$GREETING from $(pwd)"'], { env: { GREETING: 'Hello Priya' } })).stdout).toBe('Hello Priya from /work\n');
      expect((await sandbox.exec(['pwd'], { cwd: '/tmp' })).stdout).toBe('/tmp\n');
      expect((await sandbox.exec(['wc', '-c'], { stdin: 'twelve bytes' })).stdout.trim()).toBe('12');
      const started = Date.now();
      const slow = await sandbox.exec(['sleep', '30'], { timeoutMs: 1_000 });
      expect(slow.exitCode).toBe(124);
      expect(slow.stderr).toMatch(/Stopped after 1 seconds/);
      expect(Date.now() - started).toBeLessThan(10_000);
    });
  });

  it('writes files through an archive and reads them back', async () => {
    await withSandbox({ network: 'none' }, async (sandbox) => {
      const bytes = new Uint8Array(200_000).map((_, i) => i % 251);
      await sandbox.writeFiles([
        { path: 'notes/plan.md', content: '# Plan for Marcus\n' },
        { path: '/tmp/deep/very/long/path/'.padEnd(150, 'x') + '/data.bin', content: bytes },
      ]);
      expect(new TextDecoder().decode(await sandbox.readFile('notes/plan.md'))).toBe('# Plan for Marcus\n');
      const back = await sandbox.readFile('/tmp/deep/very/long/path/'.padEnd(150, 'x') + '/data.bin');
      expect(Buffer.from(back).equals(Buffer.from(bytes))).toBe(true);
      await expect(sandbox.readFile('missing.txt')).rejects.toMatchObject({ code: 'not_found' });
    });
  });

  it('starts a process with open streams', async () => {
    await withSandbox({ network: 'none' }, async (sandbox) => {
      const process = await sandbox.spawn(['sh', '-c', 'while read line; do echo "got $line"; done; echo bye >&2']);
      let stdout = '';
      let stderr = '';
      process.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
      process.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
      process.stdin.write('one\n');
      await until(() => stdout.endsWith('\n'), 'the first line');
      expect(stdout).toBe('got one\n');
      process.stdin.write('two\n');
      process.stdin.end();
      expect(await process.exit).toBe(0);
      expect(stdout).toBe('got one\ngot two\n');
      expect(stderr).toBe('bye\n');
    });
  });

  it('applies the limits, the locked-down settings and no network', async () => {
    await withSandbox({ network: 'none', limits: { memoryMb: 128 } }, async (sandbox) => {
      const inspect = await engine!.json<{ HostConfig: Record<string, unknown> }>('GET', `/containers/${sandbox.id}/json`);
      expect(inspect.HostConfig).toMatchObject({
        NetworkMode: 'none',
        Memory: 128 * 1024 * 1024,
        NanoCpus: 1e9,
        PidsLimit: 64,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges:true'],
      });
      const ping = await sandbox.exec(['sh', '-c', 'wget -q -T 2 -O- http://example.com >/dev/null 2>&1; echo $?']);
      expect(ping.stdout.trim()).not.toBe('0');
    });
  });

  it('reaches a port inside an egress sandbox through endpoint()', async () => {
    await withSandbox({ network: 'egress', ports: [8080] }, async (sandbox) => {
      await sandbox.writeFiles([{ path: '/tmp/www/index.html', content: 'hello from the sandbox' }]);
      await sandbox.spawn(['httpd', '-f', '-p', '8080', '-h', '/tmp/www']);
      const url = await sandbox.endpoint(8080);
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      let body = '';
      for (let attempt = 0; attempt < 40 && !body; attempt++) {
        body = await fetch(url)
          .then((response) => response.text())
          .catch(() => '');
        if (!body) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(body).toBe('hello from the sandbox');
    });
    const network = await engine!.json<{ Options: Record<string, string> }>('GET', `/networks/${NETWORK}`);
    expect(network.Options['com.docker.network.bridge.enable_icc']).toBe('false');
  });

  it('limits /workspace and /tmp to their size, and still moves files in and out of them', async () => {
    const small = new DockerSandboxProvider({
      ...(socketPath ? { socketPath } : {}),
      image: 'busybox:1.37.0',
      command: ['sleep', '86400'],
      init: true,
      namePrefix: 'otterflo-sandbox-test-',
      limits: { cpus: 1, memoryMb: 256, pids: 64 },
      disk: { workspaceMb: 8, tmpMb: 8 },
    });
    await withSandbox(
      { network: 'none' },
      async (sandbox) => {
        const full = await sandbox.exec(['sh', '-c', 'dd if=/dev/zero of=/tmp/big bs=1M count=20 2>&1']);
        expect(full.stdout).toMatch(/No space left on device/);
        expect(Number((await sandbox.exec(['stat', '-c', '%s', '/tmp/big'])).stdout.trim())).toBeLessThanOrEqual(8 * 1024 * 1024);
        // Docker's archive API reaches these volumes: files go in and come back out.
        await sandbox.exec(['rm', '-f', '/tmp/big']);
        await sandbox.writeFiles([{ path: '/tmp/notes.md', content: 'in a volume' }]);
        expect(new TextDecoder().decode(await sandbox.readFile('/tmp/notes.md'))).toBe('in a volume');
        expect((await sandbox.exec(['stat', '-c', '%u %a', '/workspace'])).stdout.trim()).toBe('1000 755');
      },
      small,
    );
  });

  it("stops the sandbox user's processes, and the sandbox stays up", async () => {
    await withSandbox({ network: 'none' }, async (sandbox) => {
      await sandbox.spawn(['sh', '-c', 'while true; do echo tick >> /tmp/ticks; sleep 0.05; done']);
      const lines = async () => Number((await sandbox.exec(['sh', '-c', 'wc -l < /tmp/ticks 2>/dev/null || echo 0'])).stdout.trim());
      await until(async () => (await lines()) > 2, 'the loop to write');
      await freezeSandbox(sandbox);
      const frozen = await lines();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await lines()).toBe(frozen);
      expect((await sandbox.exec(['echo', 'still here'])).stdout).toBe('still here\n');
    });
  });

  it('removes the container when stopped', async () => {
    const sandbox = await provider.create({ network: 'none' });
    await sandbox.stop();
    const response = await engine!.request('GET', `/containers/${sandbox.id}/json`);
    expect(response.status).toBe(404);
  });

  it('keeps a kept sandbox from the clean-ups until its time is up', async () => {
    const worker = `test-${Date.now()}`;
    const sandbox = await provider.create({ network: 'none', labels: { 'dev.otterflo.worker': worker } });
    try {
      await sandbox.keep!(new Date(Date.now() + 60_000));
      expect(await provider.removeWhere({ 'dev.otterflo.worker': worker })).toBe(0);
      expect((await engine!.request('GET', `/containers/${sandbox.id}/json`)).status).toBe(200);
      await sandbox.keep!(new Date(Date.now() - 1));
      expect(await provider.removeExpiredKept()).toBeGreaterThanOrEqual(1);
      expect((await engine!.request('GET', `/containers/${sandbox.id}/json`)).status).toBe(404);
    } finally {
      await sandbox.stop();
    }
  });

  it('gives each sandbox a network of its own: the gateway by name, no other sandbox, no internet', async () => {
    // A stand-in for the MCP gateway: a web server that says who it is.
    const gateway = `otterflo-sandbox-test-gateway-${Date.now()}`;
    await engine!.json('POST', '/containers/create', {
      query: { name: gateway },
      json: { Image: 'busybox:1.37.0', Cmd: ['sh', '-c', 'mkdir -p /www && echo gateway > /www/index.html && httpd -f -p 80 -h /www'] },
    });
    await engine!.ok('POST', `/containers/${gateway}/start`);
    const perRun = new DockerSandboxProvider({
      ...(socketPath ? { socketPath } : {}),
      image: 'busybox:1.37.0',
      command: ['sleep', '86400'],
      init: true,
      namePrefix: 'otterflo-sandbox-test-',
      limits: { cpus: 1, memoryMb: 256, pids: 64 },
      runNetworks: { attach: [{ container: gateway, alias: 'mcp.otterflo.internal' }] },
    });
    const fetchIn = async (sandbox: Sandbox, url: string) => (await sandbox.exec(['sh', '-c', `wget -q -T 3 -O- ${url} 2>/dev/null || echo unreachable`])).stdout.trim();
    const a = await perRun.create({ network: 'internal' });
    const b = await perRun.create({ network: 'internal' });
    try {
      // Each httpd answers once it is listening: on a busy machine that is not at once.
      await until(async () => (await fetchIn(a, 'http://mcp.otterflo.internal/')) === 'gateway', 'the gateway to answer');
      expect(await fetchIn(b, 'http://mcp.otterflo.internal/')).toBe('gateway');
      // b serves a page too, but a can't reach it.
      await b.writeFiles([{ path: '/tmp/www/index.html', content: 'sandbox b' }]);
      await b.spawn(['httpd', '-f', '-p', '8080', '-h', '/tmp/www']);
      const inspect = await engine!.json<{ Name: string; NetworkSettings: { Networks: Record<string, { IPAddress: string }> } }>('GET', `/containers/${b.id}/json`);
      const address = inspect.NetworkSettings.Networks[inspect.Name.replace(/^\//, '')]!.IPAddress;
      expect(address).toMatch(/^10\.213\./);
      await until(async () => (await fetchIn(b, 'http://127.0.0.1:8080/')) === 'sandbox b', "sandbox b's httpd to answer");
      expect(await fetchIn(a, `http://${address}:8080/`)).toBe('unreachable');
      expect(await fetchIn(a, 'http://example.com/')).toBe('unreachable');
    } finally {
      await a.stop();
      await b.stop();
      await engine!.request('DELETE', `/containers/${gateway}`, { query: { force: true } });
    }
    // Their networks went with them.
    for (const sandbox of [a, b]) {
      const name = (sandbox as unknown as { name: string }).name;
      expect((await engine!.request('GET', `/networks/${name}`)).status).toBe(404);
    }
  });
});

describe.skipIf(!hasSandboxImage)(`The sandbox image (${DEFAULT_SANDBOX_IMAGE})`, () => {
  it('runs as a non-root user, and read-only files are root-owned', async () => {
    const sandboxes = new DockerSandboxProvider({ ...(socketPath ? { socketPath } : {}), namePrefix: 'otterflo-sandbox-test-' });
    const sandbox = await sandboxes.create({ image: DEFAULT_SANDBOX_IMAGE, network: 'none' });
    try {
      expect((await sandbox.exec(['id', '-un'])).stdout.trim()).toBe('agent');
      await sandbox.writeFiles([
        { path: 'mine.txt', content: 'x' },
        { path: '/etc/otterflo/opencode.json', content: '{}', readOnly: true },
      ]);
      const owners = await sandbox.exec(['stat', '-c', '%U %a', '/workspace/mine.txt', '/etc/otterflo/opencode.json']);
      expect(owners.stdout).toBe('agent 644\nroot 640\n');
      const change = await sandbox.exec(['sh', '-c', 'echo tampered > /etc/otterflo/opencode.json']);
      expect(change.exitCode).not.toBe(0);
      expect((await sandbox.exec(['opencode', '--version'])).stdout).toContain(OPENCODE_VERSION);
    } finally {
      await sandbox.stop();
    }
  });

  it("leaves the sandbox user nowhere to write but its volumes, each with a size, and keeps the home's dotfiles", async () => {
    const sandboxes = new DockerSandboxProvider({ ...(socketPath ? { socketPath } : {}), namePrefix: 'otterflo-sandbox-test-', disk: { workspaceMb: 16, tmpMb: 16, homeMb: 8, varTmpMb: 8 } });
    const sandbox = await sandboxes.create({ image: DEFAULT_SANDBOX_IMAGE, network: 'none' });
    try {
      // Nothing on the container's own filesystem: what the user can write is on another one (a
      // volume). find lists the volumes' mount points, and /var/lock, a link to /run/lock.
      const onRoot = [
        'root=$(stat -c %d /)',
        'find / -xdev \\( -path /proc -o -path /sys \\) -prune -o -writable -print 2>/dev/null | while read -r path; do',
        '  if [ "$(stat -L -c %d "$path")" = "$root" ]; then echo "$path"; fi',
        'done',
      ].join('\n');
      expect((await sandbox.exec(['sh', '-c', onRoot])).stdout.trim()).toBe('');
      for (const folder of ['/workspace', '/home/agent', '/tmp', '/var/tmp', '/run/lock']) {
        expect((await sandbox.exec(['sh', '-c', `touch "${folder}/x" && echo ok`])).stdout.trim(), folder).toBe('ok');
      }
      // A full home stops at its size, not at the host's disk.
      const fill = await sandbox.exec(['sh', '-c', 'head -c 50000000 /dev/zero > ~/fill; stat -c %s ~/fill']);
      expect(Number(fill.stdout.trim())).toBeLessThanOrEqual(8 * 1024 * 1024);
      // The home starts from the image's skeleton.
      expect((await sandbox.exec(['sh', '-c', 'ls -A ~'])).stdout).toMatch(/\.bashrc/);
    } finally {
      await sandbox.stop();
    }
  });
});
