// A small client for the Docker Engine API over its Unix socket (or plain TCP), with no
// dependencies. It covers what the sandbox provider needs: containers, exec, archives,
// networks and images. https://docs.docker.com/reference/api/engine/
import http from 'node:http';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { SandboxError } from '../errors.js';

export const DEFAULT_DOCKER_API_VERSION = '1.44';

export interface DockerEngineOptions {
  /** Path of the Docker socket. Default: `DOCKER_HOST` when it is `unix://…`, else /var/run/docker.sock. */
  socketPath?: string;
  /** A TCP Docker host without TLS, such as `tcp://127.0.0.1:2375`. Used instead of the socket. */
  host?: string;
  /** Engine API version for request paths. Default 1.44 (Docker 25 and later). */
  apiVersion?: string;
  /** How long a plain request may take. Default one minute. */
  timeoutMs?: number;
}

export interface EngineRequest {
  query?: Record<string, string | number | boolean | undefined>;
  json?: unknown;
  body?: Uint8Array;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** The most of the response body to read. A larger one fails with `too_large` and is not read further. */
  maxBytes?: number;
}

export interface EngineResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/** Where Docker listens, from `DOCKER_HOST` or the default socket. */
export function dockerTarget(env: NodeJS.ProcessEnv = process.env): { socketPath?: string; host?: string } {
  const dockerHost = env.DOCKER_HOST?.trim();
  if (dockerHost?.startsWith('unix://')) return { socketPath: dockerHost.slice('unix://'.length) };
  if (dockerHost?.startsWith('tcp://') || dockerHost?.startsWith('http://')) return { host: dockerHost };
  return { socketPath: '/var/run/docker.sock' };
}

/**
 * Finds a Docker socket that answers, for development machines where Docker Desktop,
 * OrbStack, Colima or rootless Docker put it somewhere else. Returns undefined when none do.
 */
export async function findDockerSocket(env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  const home = homedir();
  const candidates = [
    dockerTarget(env).socketPath,
    '/var/run/docker.sock',
    join(home, '.docker/run/docker.sock'),
    join(home, '.orbstack/run/docker.sock'),
    join(home, '.colima/default/docker.sock'),
    env.XDG_RUNTIME_DIR ? join(env.XDG_RUNTIME_DIR, 'docker.sock') : undefined,
  ];
  for (const socketPath of new Set(candidates)) {
    if (!socketPath || !existsSync(socketPath)) continue;
    if (await new DockerEngine({ socketPath, timeoutMs: 2_000 }).ping()) return socketPath;
  }
  return undefined;
}

export class DockerEngine {
  readonly socketPath: string | undefined;
  readonly #host: { hostname: string; port: number } | undefined;
  readonly #prefix: string;
  readonly #timeoutMs: number;

  constructor(options: DockerEngineOptions = {}) {
    const target = options.socketPath || options.host ? options : dockerTarget();
    if (target.host) {
      const url = new URL(target.host.replace(/^tcp:\/\//, 'http://'));
      this.#host = { hostname: url.hostname, port: Number(url.port || 2375) };
      this.socketPath = undefined;
    } else {
      this.socketPath = target.socketPath ?? '/var/run/docker.sock';
      this.#host = undefined;
    }
    this.#prefix = `/v${(options.apiVersion ?? DEFAULT_DOCKER_API_VERSION).replace(/^v/, '')}`;
    this.#timeoutMs = options.timeoutMs ?? 60_000;
  }

  /** Where this client talks to Docker, for messages. */
  get address(): string {
    return this.#host ? `tcp://${this.#host.hostname}:${this.#host.port}` : `unix://${this.socketPath}`;
  }

  async ping(): Promise<boolean> {
    try {
      const response = await this.request('GET', '/_ping', { timeoutMs: 2_000 });
      return response.status === 200;
    } catch {
      return false;
    }
  }

  /** Sends one request and reads the whole response. Never throws for HTTP error statuses. */
  request(method: string, path: string, request: EngineRequest = {}): Promise<EngineResponse> {
    return new Promise((resolve, reject) => {
      const req = http.request(this.#options(method, path, request));
      const timeoutMs = request.timeoutMs ?? this.#timeoutMs;
      req.setTimeout(timeoutMs, () => req.destroy(new SandboxError('docker_error', `Docker did not answer within ${Math.round(timeoutMs / 1000)} seconds.`)));
      req.on('error', (error) => reject(this.#transportError(error)));
      req.on('response', (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (request.maxBytes !== undefined && size > request.maxBytes) {
            reject(new SandboxError('too_large', `Docker's answer is larger than ${request.maxBytes} bytes.`));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('error', (error) => reject(this.#transportError(error)));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.end(this.#body(request));
    });
  }

  /** Like `request`, but parses JSON and throws `SandboxError` for statuses of 400 and up. */
  async json<T>(method: string, path: string, request: EngineRequest = {}): Promise<T> {
    const response = await this.request(method, path, request);
    if (response.status >= 400) throw engineError(response);
    if (response.body.length === 0) return undefined as T;
    return JSON.parse(response.body.toString('utf8')) as T;
  }

  /** Throws `SandboxError` for statuses of 400 and up, and returns the raw body. */
  async ok(method: string, path: string, request: EngineRequest = {}): Promise<EngineResponse> {
    const response = await this.request(method, path, request);
    if (response.status >= 400) throw engineError(response);
    return response;
  }

  /**
   * Starts a request that Docker upgrades to a raw stream, as `POST /exec/{id}/start` does.
   * Resolves with the connection once Docker answers `101`.
   */
  hijack(path: string, json: unknown): Promise<Duplex> {
    return new Promise((resolve, reject) => {
      const req = http.request(
        this.#options('POST', path, { json, headers: { Connection: 'Upgrade', Upgrade: 'tcp' } }),
      );
      req.on('error', (error) => reject(this.#transportError(error)));
      req.on('upgrade', (_res, socket, head) => {
        if (head.length > 0) socket.unshift(head);
        resolve(socket);
      });
      req.on('response', (res) => {
        // Docker answered without upgrading: an error, or a plain streamed body.
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const response = { status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) };
          if (response.status >= 400) reject(engineError(response));
          else reject(new SandboxError('docker_error', 'Docker did not open a stream for the command.'));
        });
      });
      req.end(this.#body({ json }));
    });
  }

  #options(method: string, path: string, request: EngineRequest): http.RequestOptions {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(request.query ?? {})) {
      if (value !== undefined) query.set(key, String(value));
    }
    const search = query.size > 0 ? `?${query}` : '';
    const headers: Record<string, string> = { ...request.headers };
    if (request.json !== undefined) headers['Content-Type'] = 'application/json';
    else if (request.body !== undefined) headers['Content-Type'] ??= 'application/x-tar';
    const body = this.#body(request);
    if (body) headers['Content-Length'] = String(body.length);
    const fullPath = path === '/_ping' ? path : `${this.#prefix}${path}${search}`;
    const base = { method, path: path === '/_ping' ? path : fullPath, headers };
    return this.#host ? { ...base, hostname: this.#host.hostname, port: this.#host.port } : { ...base, socketPath: this.socketPath };
  }

  #body(request: EngineRequest): Buffer | undefined {
    if (request.json !== undefined) return Buffer.from(JSON.stringify(request.json));
    if (request.body !== undefined) return Buffer.from(request.body.buffer, request.body.byteOffset, request.body.byteLength);
    return undefined;
  }

  #transportError(error: unknown): SandboxError {
    if (error instanceof SandboxError) return error;
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ECONNREFUSED' || code === 'EACCES' || code === 'EPERM') {
      const hint = code === 'EACCES' || code === 'EPERM' ? 'The worker is not allowed to use it.' : 'Is Docker running?';
      return new SandboxError('docker_unavailable', `Can't reach Docker at ${this.address}. ${hint}`, { cause: error });
    }
    return new SandboxError('docker_error', `Lost the connection to Docker at ${this.address}.`, { cause: error });
  }
}

export function engineError(response: EngineResponse): SandboxError {
  let message = '';
  try {
    message = (JSON.parse(response.body.toString('utf8')) as { message?: string }).message ?? '';
  } catch {
    message = response.body.toString('utf8').slice(0, 300);
  }
  const text = message ? `Docker: ${message}` : `Docker answered ${response.status}.`;
  return new SandboxError(response.status === 404 ? 'not_found' : 'docker_error', text, { status: response.status });
}

/** Splits Docker's multiplexed stream into stdout and stderr as it arrives, and ends both with it. */
export function demuxInto(stream: NodeJS.ReadableStream, stdout: NodeJS.WritableStream, stderr: NodeJS.WritableStream): void {
  let pending: Buffer = Buffer.alloc(0);
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    stdout.end();
    stderr.end();
  };
  stream.on('data', (chunk: Buffer) => {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    while (pending.length >= 8) {
      const length = pending.readUInt32BE(4);
      if (pending.length < 8 + length) break;
      (pending[0] === 2 ? stderr : stdout).write(pending.subarray(8, 8 + length));
      pending = pending.subarray(8 + length);
    }
  });
  stream.on('end', end);
  stream.on('close', end);
  stream.on('error', end);
}

/**
 * Reads Docker's multiplexed stream (8-byte frame headers: stream type, three zero bytes,
 * big-endian length). Keeps at most `maxBytes` of each stream.
 */
export function demuxStream(
  stream: NodeJS.ReadableStream,
  maxBytes: number,
): Promise<{ stdout: Buffer; stderr: Buffer; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let truncated = false;
    let pending: Buffer = Buffer.alloc(0);

    const keep = (target: Buffer[], payload: Buffer, used: number): number => {
      const room = maxBytes - used;
      if (room <= 0) {
        truncated = true;
        return used;
      }
      if (payload.length > room) truncated = true;
      const kept = payload.subarray(0, room);
      target.push(kept);
      return used + kept.length;
    };

    stream.on('data', (chunk: Buffer) => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length >= 8) {
        const kind = pending[0];
        const length = pending.readUInt32BE(4);
        if (pending.length < 8 + length) break;
        const payload = pending.subarray(8, 8 + length);
        if (kind === 2) errBytes = keep(err, payload, errBytes);
        else outBytes = keep(out, payload, outBytes);
        pending = pending.subarray(8 + length);
      }
    });
    stream.on('error', reject);
    stream.on('end', () => resolve({ stdout: Buffer.concat(out), stderr: Buffer.concat(err), truncated }));
    stream.on('close', () => resolve({ stdout: Buffer.concat(out), stderr: Buffer.concat(err), truncated }));
  });
}
