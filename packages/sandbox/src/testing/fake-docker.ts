// A fake Docker Engine API on a Unix socket, for tests. It keeps containers, files and
// networks in memory and runs exec commands through a handler.
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { createTar, readTar } from '../docker/tar.js';

export interface FakeExec {
  Cmd: string[];
  Env: string[];
  WorkingDir: string;
  AttachStdin: boolean;
}

export interface FakeContainer {
  id: string;
  name: string;
  body: Record<string, unknown>;
  running: boolean;
  files: Map<string, { content: Uint8Array; mode: number; uid: number; gid: number }>;
  ports: Record<string, string>;
  /** Networks it joined after it was created (`POST /networks/{name}/connect`). */
  connected: string[];
}

export type ExecHandler = (
  exec: FakeExec & { stdin: Buffer },
  container: FakeContainer,
) => { stdout?: string; stderr?: string; exitCode?: number } | undefined;

export class FakeDocker {
  readonly socketPath: string;
  readonly requests: { method: string; path: string }[] = [];
  readonly containers = new Map<string, FakeContainer>();
  readonly execs = new Map<string, FakeExec & { exitCode: number; container: string }>();
  readonly networks = new Map<string, Record<string, unknown>>();
  /** Who is on each network: container id or name → its aliases there. */
  readonly endpoints = new Map<string, Map<string, string[]>>();
  /** Containers that exist outside the fake, such as the MCP gateway, by name. */
  readonly externals = new Set<string>();
  readonly images = new Set<string>(['otterflo-sandbox:test']);
  /** Images a pull can find. */
  readonly pullable = new Set<string>();
  onExec: ExecHandler = () => undefined;

  readonly #server: http.Server;
  #next = 1;
  #port = 40000;

  constructor() {
    this.socketPath = join(mkdtempSync(join(tmpdir(), 'otterflo-fake-docker-')), 'docker.sock');
    this.#server = http.createServer((req, res) => void this.#route(req, res));
    this.#server.on('upgrade', (req, socket, head) => this.#upgrade(req, socket, head));
  }

  async listen(): Promise<void> {
    await new Promise<void>((resolve) => this.#server.listen(this.socketPath, resolve));
  }

  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  container(): FakeContainer {
    const first = [...this.containers.values()][0];
    if (!first) throw new Error('No container was created.');
    return first;
  }

  async #route(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://docker');
    const path = url.pathname.replace(/^\/v1\.\d+/, '');
    const raw = await readBody(req);
    this.requests.push({ method: req.method ?? 'GET', path: path + url.search });
    const json = () => JSON.parse(raw.toString('utf8') || '{}') as Record<string, unknown>;

    if (path === '/_ping') return void res.writeHead(200).end('OK');

    const image = /^\/images\/(.+)\/json$/.exec(path);
    if (req.method === 'GET' && image) {
      const name = decodeURIComponent(image[1] as string);
      return this.images.has(name) ? send(res, 200, { Id: `sha256:${name}` }) : send(res, 404, { message: `No such image: ${name}` });
    }
    if (req.method === 'POST' && path === '/images/create') {
      const ref = `${url.searchParams.get('fromImage')}:${url.searchParams.get('tag')}`;
      if (!this.pullable.has(ref)) return send(res, 200, { errorDetail: { message: 'pull access denied' }, error: 'pull access denied' });
      this.images.add(ref);
      return send(res, 200, { status: 'Downloaded newer image' });
    }
    if (req.method === 'GET' && path === '/networks') {
      const wanted = (JSON.parse(url.searchParams.get('filters') ?? '{}') as { label?: string[] }).label ?? [];
      const matches = (network: Record<string, unknown>) =>
        wanted.every((filter) => {
          const [key, value] = filter.split('=');
          return (network.Labels as Record<string, string> | undefined)?.[key as string] === value;
        });
      return send(
        res,
        200,
        [...this.networks.values()].filter(matches).map((network) => ({ Name: network.Name, Created: network.Created, Labels: network.Labels })),
      );
    }
    const network = /^\/networks\/([^/]+)$/.exec(path);
    if (req.method === 'GET' && network) {
      const name = decodeURIComponent(network[1] as string);
      const found = this.networks.get(name);
      if (!found) return send(res, 404, { message: 'network not found' });
      const containers = Object.fromEntries([...(this.endpoints.get(name) ?? new Map()).keys()].map((id) => [id, { Name: id }]));
      return send(res, 200, { ...found, Containers: containers });
    }
    if (req.method === 'DELETE' && network) {
      const name = decodeURIComponent(network[1] as string);
      if (!this.networks.has(name)) return send(res, 404, { message: 'network not found' });
      if (this.endpoints.get(name)?.size) return send(res, 403, { message: `error while removing network: network ${name} has active endpoints` });
      this.networks.delete(name);
      this.endpoints.delete(name);
      return void res.writeHead(204).end();
    }
    if (req.method === 'POST' && path === '/networks/create') {
      const body = json();
      const subnet = (body.IPAM as { Config?: { Subnet?: string }[] } | undefined)?.Config?.[0]?.Subnet;
      const taken = subnet && [...this.networks.values()].some((other) => (other.IPAM as { Config?: { Subnet?: string }[] } | undefined)?.Config?.[0]?.Subnet === subnet);
      if (taken) return send(res, 403, { message: 'Pool overlaps with other one on this address space' });
      this.networks.set(String(body.Name), { ...body, Created: new Date().toISOString() });
      this.endpoints.set(String(body.Name), new Map());
      return send(res, 201, { Id: `net-${this.#next++}` });
    }
    const connect = /^\/networks\/([^/]+)\/(connect|disconnect)$/.exec(path);
    if (req.method === 'POST' && connect) {
      const name = decodeURIComponent(connect[1] as string);
      const body = json() as { Container?: string; EndpointConfig?: { Aliases?: string[] } };
      const key = String(body.Container);
      const target = this.containers.get(key);
      if (!this.networks.has(name)) return send(res, 404, { message: 'network not found' });
      if (!target && !this.externals.has(key) && connect[2] === 'connect') return send(res, 404, { message: `No such container: ${key}` });
      const endpoints = this.endpoints.get(name) ?? new Map<string, string[]>();
      this.endpoints.set(name, endpoints);
      if (connect[2] === 'connect') {
        endpoints.set(key, body.EndpointConfig?.Aliases ?? []);
        target?.connected.push(name);
      } else {
        endpoints.delete(key);
        if (target) target.connected = target.connected.filter((joined) => joined !== name);
      }
      return void res.writeHead(200).end();
    }
    if (req.method === 'GET' && path === '/containers/json') {
      const wanted = (JSON.parse(url.searchParams.get('filters') ?? '{}') as { label?: string[] }).label ?? [];
      const matches = (container: FakeContainer) =>
        wanted.every((filter) => {
          const [key, value] = filter.split('=');
          return (container.body.Labels as Record<string, string> | undefined)?.[key as string] === value;
        });
      return send(res, 200, [...this.containers.values()].filter(matches).map((container) => ({ Id: container.id, Names: [`/${container.name}`], Created: 0 })));
    }
    if (req.method === 'POST' && path === '/containers/create') {
      const body = json();
      if (!this.images.has(String(body.Image))) return send(res, 404, { message: `No such image: ${body.Image}` });
      const id = `c${this.#next++}`.padEnd(12, '0');
      const ports: Record<string, string> = {};
      const published = Object.keys((body.HostConfig as { PortBindings?: Record<string, unknown> } | undefined)?.PortBindings ?? {});
      for (const port of published) ports[port] = String(this.#port++);
      this.containers.set(id, { id, name: url.searchParams.get('name') ?? id, body, running: false, files: new Map(), ports, connected: [] });
      const mode = String((body.HostConfig as { NetworkMode?: string } | undefined)?.NetworkMode ?? '');
      this.endpoints.get(mode)?.set(id, []);
      return send(res, 201, { Id: id });
    }
    const exec = /^\/exec\/([^/]+)\/json$/.exec(path);
    if (req.method === 'GET' && exec) {
      const found = this.execs.get(exec[1] as string);
      return found ? send(res, 200, { Running: false, ExitCode: found.exitCode }) : send(res, 404, { message: 'No such exec' });
    }
    const container = /^\/containers\/([^/]+)(\/[a-z]+)?$/.exec(path);
    const found = container ? this.containers.get(container[1] as string) : undefined;
    if (container && !found) return send(res, 404, { message: `No such container: ${container[1]}` });
    if (!found || !container) return send(res, 404, { message: 'page not found' });
    const action = container[2] ?? '';

    if (req.method === 'POST' && action === '/start') {
      found.running = true;
      return void res.writeHead(204).end();
    }
    if (req.method === 'POST' && action === '/rename') {
      found.name = url.searchParams.get('name') ?? found.name;
      return void res.writeHead(204).end();
    }
    if (req.method === 'GET' && action === '/json') {
      const hostConfig = found.body.HostConfig as Record<string, unknown>;
      const joined = [String(hostConfig.NetworkMode), ...found.connected].filter((name) => name !== 'none');
      return send(res, 200, {
        Id: found.id,
        Name: `/${found.name}`,
        Config: { WorkingDir: '/workspace', Labels: found.body.Labels },
        HostConfig: hostConfig,
        NetworkSettings: {
          Ports: Object.fromEntries(Object.entries(found.ports).map(([port, hostPort]) => [port, [{ HostIp: '127.0.0.1', HostPort: hostPort }]])),
          Networks: Object.fromEntries(joined.map((name, i) => [name, { IPAddress: `10.89.${i}.${this.containers.size + 1}` }])),
        },
      });
    }
    if (req.method === 'DELETE' && action === '') {
      this.containers.delete(found.id);
      for (const endpoints of this.endpoints.values()) endpoints.delete(found.id);
      return void res.writeHead(204).end();
    }
    if (req.method === 'POST' && action === '/exec') {
      const body = json() as unknown as FakeExec;
      const id = `e${this.#next++}`;
      this.execs.set(id, { ...body, exitCode: -1, container: found.id });
      return send(res, 201, { Id: id });
    }
    if (req.method === 'PUT' && action === '/archive') {
      const base = url.searchParams.get('path') ?? '/';
      for (const entry of readTar(raw)) {
        if (entry.type !== 'file') continue;
        const header = readOwner(raw, entry.path);
        found.files.set(join(base, entry.path), { content: entry.content, mode: entry.mode, ...header });
      }
      return void res.writeHead(200).end();
    }
    if (req.method === 'GET' && action === '/archive') {
      const file = found.files.get(url.searchParams.get('path') ?? '');
      if (!file) return send(res, 404, { message: 'Could not find the file' });
      const name = (url.searchParams.get('path') ?? 'file').split('/').pop() as string;
      res.writeHead(200, { 'content-type': 'application/x-tar' });
      return void res.end(createTar([{ path: name, content: file.content, mode: file.mode }]));
    }
    return send(res, 404, { message: 'page not found' });
  }

  #upgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(req.url ?? '/', 'http://docker');
    const id = /\/exec\/([^/]+)\/start$/.exec(url.pathname)?.[1];
    const exec = id ? this.execs.get(id) : undefined;
    if (!exec) {
      socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    const bodyLength = Number(req.headers['content-length'] ?? 0);
    let received = head;
    const run = () => {
      const stdin = received.subarray(bodyLength);
      const container = this.containers.get(exec.container) as FakeContainer;
      const result = this.onExec({ ...exec, stdin }, container) ?? defaultExec(exec);
      exec.exitCode = result.exitCode ?? 0;
      if (result.stdout) socket.write(frame(1, result.stdout));
      if (result.stderr) socket.write(frame(2, result.stderr));
      socket.end();
    };
    socket.write('HTTP/1.1 101 UPGRADED\r\nContent-Type: application/vnd.docker.multiplexed-stream\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n');
    if (!exec.AttachStdin) return run();
    socket.on('data', (chunk: Buffer) => (received = Buffer.concat([received, chunk])));
    socket.on('end', run);
  }
}

function defaultExec(exec: FakeExec): { stdout?: string; stderr?: string; exitCode?: number } {
  const script = exec.Cmd.join(' ');
  if (script.includes('id -u && id -g')) return { stdout: '1000\n1000\n' };
  if (exec.Cmd[0] === 'mkdir') return {};
  return { exitCode: 0 };
}

function frame(stream: number, text: string): Buffer {
  const payload = Buffer.from(text);
  const header = Buffer.alloc(8);
  header[0] = stream;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

/** uid and gid from the USTAR header of the entry at `path`. */
function readOwner(archive: Buffer, path: string): { uid: number; gid: number } {
  for (let offset = 0; offset + 512 <= archive.length; offset += 512) {
    const name = archive.subarray(offset, offset + 100).toString('utf8').replace(/\0.*$/s, '');
    const prefix = archive.subarray(offset + 345, offset + 500).toString('utf8').replace(/\0.*$/s, '');
    if ((prefix ? `${prefix}/${name}` : name) === path) {
      const number = (start: number) => parseInt(archive.subarray(offset + start, offset + start + 8).toString('utf8').replace(/\0.*$/s, ''), 8);
      return { uid: number(108), gid: number(116) };
    }
  }
  return { uid: -1, gid: -1 };
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

async function readBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}
