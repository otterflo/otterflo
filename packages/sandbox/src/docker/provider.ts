import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import { PassThrough } from 'node:stream';
import { SandboxError, isSandboxError } from '../errors.js';
import type {
  ExecOptions,
  ExecResult,
  Sandbox,
  SandboxCreateOptions,
  SandboxFile,
  SandboxLimits,
  SandboxNetwork,
  SandboxProcess,
  SandboxProvider,
} from '../types.js';
import { DockerEngine, type DockerEngineOptions, demuxInto, demuxStream } from './engine.js';
import { createTar, readTar, type TarEntryInput } from './tar.js';

/** Label on every sandbox container and network, for finding and cleaning them up. */
export const SANDBOX_LABEL = 'dev.otterflo.sandbox';
export const DEFAULT_EGRESS_NETWORK = 'otterflo-sandbox-egress';
export const DEFAULT_LIMITS: Required<SandboxLimits> = { cpus: 2, memoryMb: 2048, pids: 512 };

const DEFAULT_MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
const TIMEOUT_EXIT_CODE = 124;

export interface DockerSandboxProviderOptions extends DockerEngineOptions {
  /** A ready client, mostly for tests. Otherwise one is made from the socket options. */
  engine?: DockerEngine;
  /** Image used when `create` names none. */
  image?: string;
  /** Pull an image that is not on the machine. Default `missing`. */
  pull?: 'missing' | 'never';
  /** Default limits. Each `create` can lower or raise them. */
  limits?: SandboxLimits;
  /** The bridge network for `egress` sandboxes. Created when missing, with traffic between containers off. */
  egressNetwork?: string;
  /**
   * An existing internal network (no route to the internet) where sandboxes reach the Otterflo
   * MCP endpoint and the model proxy by name. `internal` sandboxes join only this network, and
   * `egress` sandboxes join it next to the egress network. It is never created here: the
   * deployment creates it with the services sandboxes may reach.
   */
  internalNetwork?: string;
  /**
   * A network the worker shares with the sandboxes, such as `internalNetwork` when the worker
   * runs in a container on it. `endpoint` then answers with the sandbox's address on that
   * network, and no port is published on the Docker host.
   */
  endpointNetwork?: string;
  /** Extra `/etc/hosts` entries, such as `host.docker.internal:host-gateway` on Linux. */
  extraHosts?: string[];
  /** Where published ports listen on the Docker host. Default 127.0.0.1. */
  publishAddress?: string;
  /**
   * The host name the worker uses to reach published ports. Default 127.0.0.1. A worker that
   * runs in a container on Docker Desktop or OrbStack uses `host.docker.internal`.
   */
  endpointHost?: string;
  /** Start of each container's name. Default `otterflo-sandbox-`. */
  namePrefix?: string;
  /** Output kept per stream for each exec. Default 10 MiB. */
  maxOutputBytes?: number;
  /**
   * The container's main command. It must keep running: the sandbox images do (`sleep
   * infinity` under tini), so the default is the image's own.
   */
  command?: string[];
  /** Run Docker's init as PID 1, for images without one. Default false: the sandbox images use tini. */
  init?: boolean;
}

interface ContainerInspect {
  Id: string;
  Name: string;
  Config: { WorkingDir?: string; User?: string; Labels?: Record<string, string> };
  NetworkSettings: {
    Ports?: Record<string, { HostIp: string; HostPort: string }[] | null>;
    Networks?: Record<string, { IPAddress?: string } | null>;
  };
}

/**
 * Sandboxes as Docker containers, one per run, through the Docker Engine API.
 *
 * The worker needs the Docker socket (in development and on a self-hosted install). Access to
 * the socket is root on the Docker host, so run the worker only where that is acceptable, or
 * put a socket proxy in front that allows only containers, exec, archive, networks and images.
 */
export class DockerSandboxProvider implements SandboxProvider {
  readonly kind = 'docker' as const;
  readonly engine: DockerEngine;
  readonly #options: DockerSandboxProviderOptions;
  #networkReady: Promise<void> | undefined;

  constructor(options: DockerSandboxProviderOptions = {}) {
    this.#options = options;
    this.engine = options.engine ?? new DockerEngine(options);
  }

  async create(options: SandboxCreateOptions = {}): Promise<Sandbox> {
    const image = options.image ?? this.#options.image;
    if (!image) throw new SandboxError('invalid', 'No sandbox image was given.');
    const network = options.network ?? 'egress';
    const ports = [...new Set(options.ports ?? [])];
    if (network === 'none' && ports.length > 0) {
      throw new SandboxError('no_network', 'A sandbox without a network has no ports to reach. Use network "internal" or "egress".');
    }
    const internal = this.#options.internalNetwork;
    if (network === 'internal' && !internal) {
      throw new SandboxError('no_network', 'There is no internal sandbox network on this server. Set internalNetwork, or use network "egress".');
    }
    // Ports on an internal network can't be published on the Docker host: the worker shares the network instead.
    const viaNetwork = this.#options.endpointNetwork;
    if (network === 'internal' && ports.length > 0 && viaNetwork !== internal) {
      throw new SandboxError('no_network', `The worker can't reach ports on the internal network. Set endpointNetwork to ${internal}.`);
    }
    for (const port of ports) {
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SandboxError('invalid', `${port} is not a port.`);
    }
    const limits = { ...DEFAULT_LIMITS, ...this.#options.limits, ...options.limits };
    const name = `${this.#options.namePrefix ?? 'otterflo-sandbox-'}${randomUUID().slice(0, 13)}`;

    await this.#ensureImage(image);
    if (network !== 'none' && internal) await this.#checkNetwork(internal);
    const networkName = network === 'egress' ? await this.#ensureEgressNetwork() : network === 'internal' ? (internal as string) : 'none';
    // Ports are published only when the worker doesn't share a network with the sandbox.
    const publish = ports.length > 0 && !viaNetwork;

    const memory = Math.round(limits.memoryMb * 1024 * 1024);
    const publishAddress = this.#options.publishAddress ?? '127.0.0.1';
    const created = await this.engine.json<{ Id: string }>('POST', '/containers/create', {
      query: { name },
      json: {
        Image: image,
        ...(this.#options.command ? { Cmd: this.#options.command } : {}),
        Env: Object.entries(options.env ?? {}).map(([key, value]) => `${key}=${value}`),
        Labels: { ...options.labels, [SANDBOX_LABEL]: '1', 'dev.otterflo.sandbox.created': new Date().toISOString() },
        ExposedPorts: Object.fromEntries(ports.map((port) => [`${port}/tcp`, {}])),
        HostConfig: {
          NetworkMode: networkName,
          PortBindings: publish ? Object.fromEntries(ports.map((port) => [`${port}/tcp`, [{ HostIp: publishAddress, HostPort: '' }]])) : {},
          ...(this.#options.extraHosts?.length && network !== 'none' ? { ExtraHosts: this.#options.extraHosts } : {}),
          Memory: memory,
          MemorySwap: memory,
          NanoCpus: Math.round(limits.cpus * 1e9),
          PidsLimit: limits.pids,
          CapDrop: ['ALL'],
          SecurityOpt: ['no-new-privileges:true'],
          ...(this.#options.init ? { Init: true } : {}),
        },
      },
    });

    try {
      // An egress sandbox also joins the internal network, for the MCP endpoint and the model proxy.
      if (network === 'egress' && internal) {
        await this.engine.ok('POST', `/networks/${encodeURIComponent(internal)}/connect`, { json: { Container: created.Id } });
      }
      await this.engine.ok('POST', `/containers/${created.Id}/start`);
      const inspect = await this.engine.json<ContainerInspect>('GET', `/containers/${created.Id}/json`);
      const sandbox = new DockerSandbox(this.engine, inspect, {
        endpointHost: this.#options.endpointHost ?? '127.0.0.1',
        ...(viaNetwork ? { endpointNetwork: viaNetwork } : {}),
        maxOutputBytes: this.#options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES,
        network,
        // Images without a working directory report it as an empty string.
        workdir: options.workdir || inspect.Config.WorkingDir || '/',
      });
      await sandbox.prepare();
      return sandbox;
    } catch (error) {
      await this.engine.request('DELETE', `/containers/${created.Id}`, { query: { force: true, v: true } }).catch(() => undefined);
      throw error;
    }
  }

  /** Whether an image is on the Docker host. */
  async hasImage(image: string): Promise<boolean> {
    const found = await this.engine.request('GET', `/images/${encodeURIComponent(image)}/json`);
    if (found.status === 200) return true;
    if (found.status === 404) return false;
    throw new SandboxError('docker_error', `Docker could not check the image ${image}.`, { status: found.status });
  }

  /**
   * Removes sandbox containers older than `olderThanMs`, such as those left by a worker that
   * stopped mid-run. Returns how many were removed.
   */
  async removeStale(olderThanMs: number): Promise<number> {
    const cutoff = Date.now() - olderThanMs;
    return this.#remove({}, (container) => container.Created * 1000 <= cutoff);
  }

  /**
   * Removes the sandbox containers that carry all of `labels`, such as every sandbox a worker
   * started (`dev.otterflo.worker`) or the one of a run (`dev.otterflo.run`). Returns how many.
   */
  async removeWhere(labels: Record<string, string>): Promise<number> {
    if (Object.keys(labels).length === 0) throw new SandboxError('invalid', 'Name at least one label, so this never removes every sandbox.');
    return this.#remove(labels, () => true);
  }

  async #remove(labels: Record<string, string>, keep: (container: { Id: string; Created: number }) => boolean): Promise<number> {
    const filters = [`${SANDBOX_LABEL}=1`, ...Object.entries(labels).map(([key, value]) => `${key}=${value}`)];
    const containers = await this.engine.json<{ Id: string; Created: number }[]>('GET', '/containers/json', {
      query: { all: true, filters: JSON.stringify({ label: filters }) },
    });
    let removed = 0;
    for (const container of containers) {
      if (!keep(container)) continue;
      const response = await this.engine.request('DELETE', `/containers/${container.Id}`, { query: { force: true, v: true } });
      if (response.status < 400 || response.status === 404) removed++;
    }
    return removed;
  }

  async #checkNetwork(name: string): Promise<void> {
    const found = await this.engine.request('GET', `/networks/${encodeURIComponent(name)}`);
    if (found.status === 200) return;
    if (found.status === 404) {
      throw new SandboxError('no_network', `The sandbox network ${name} does not exist. Start it with the dev stack (make up), or create it.`);
    }
    throw new SandboxError('docker_error', `Docker could not check the network ${name}.`, { status: found.status });
  }

  async #ensureImage(image: string): Promise<void> {
    const found = await this.engine.request('GET', `/images/${encodeURIComponent(image)}/json`);
    if (found.status === 200) return;
    if (found.status !== 404) throw new SandboxError('docker_error', `Docker could not check the image ${image}.`, { status: found.status });
    if ((this.#options.pull ?? 'missing') === 'never') throw imageMissing(image);
    const { name, tag } = splitImage(image);
    const pulled = await this.engine.request('POST', '/images/create', { query: { fromImage: name, tag }, timeoutMs: 10 * 60_000 });
    // Pull progress streams as JSON lines; a failure shows up as an `error` line.
    const failed = pulled.status >= 400 || /"error(Detail)?"\s*:/.test(pulled.body.toString('utf8'));
    if (failed) throw imageMissing(image);
  }

  #ensureEgressNetwork(): Promise<string> {
    const name = this.#options.egressNetwork ?? DEFAULT_EGRESS_NETWORK;
    this.#networkReady ??= (async () => {
      const found = await this.engine.request('GET', `/networks/${encodeURIComponent(name)}`);
      if (found.status === 200) return;
      const created = await this.engine.request('POST', '/networks/create', {
        json: {
          Name: name,
          Driver: 'bridge',
          CheckDuplicate: true,
          Labels: { [SANDBOX_LABEL]: '1' },
          Options: { 'com.docker.network.bridge.enable_icc': 'false' },
        },
      });
      // 409: another worker created it first.
      if (created.status >= 400 && created.status !== 409) {
        throw new SandboxError('docker_error', `Docker could not create the network ${name}.`, { status: created.status });
      }
    })().catch((error: unknown) => {
      this.#networkReady = undefined;
      throw error;
    });
    return this.#networkReady.then(() => name);
  }
}

export class DockerSandbox implements Sandbox {
  readonly id: string;
  readonly name: string;
  readonly workdir: string;
  readonly #engine: DockerEngine;
  readonly #inspect: ContainerInspect;
  readonly #endpointHost: string;
  readonly #endpointNetwork: string | undefined;
  readonly #maxOutputBytes: number;
  readonly #network: SandboxNetwork;
  #owner = { uid: 0, gid: 0 };
  #stopped = false;

  constructor(
    engine: DockerEngine,
    inspect: ContainerInspect,
    options: { endpointHost: string; endpointNetwork?: string; maxOutputBytes: number; network: SandboxNetwork; workdir: string },
  ) {
    this.#engine = engine;
    this.#inspect = inspect;
    this.id = inspect.Id;
    this.name = inspect.Name.replace(/^\//, '');
    this.workdir = options.workdir;
    this.#endpointHost = options.endpointHost;
    this.#endpointNetwork = options.endpointNetwork;
    this.#maxOutputBytes = options.maxOutputBytes;
    this.#network = options.network;
  }

  /** Learns the sandbox user's ids and makes sure the workdir exists. */
  async prepare(): Promise<void> {
    const result = await this.exec(['sh', '-c', 'id -u && id -g && mkdir -p -- "$1"', 'sh', this.workdir], { cwd: '/' });
    if (result.exitCode !== 0) {
      throw new SandboxError('docker_error', `The sandbox could not create its workdir ${this.workdir}: ${result.stderr.trim()}`);
    }
    const [uid, gid] = result.stdout.trim().split(/\s+/).map(Number);
    this.#owner = { uid: uid ?? 0, gid: gid ?? 0 };
  }

  async exec(command: string[], options: ExecOptions = {}): Promise<ExecResult> {
    if (command.length === 0) throw new SandboxError('invalid', 'The command is empty.');
    this.#assertRunning();
    const timeoutSeconds = options.timeoutMs === undefined ? undefined : Math.max(1, Math.ceil(options.timeoutMs / 1000));
    // Docker has no way to kill an exec, so coreutils/busybox `timeout` stops it inside the sandbox.
    const cmd = timeoutSeconds === undefined ? command : ['timeout', '-k', '5', String(timeoutSeconds), ...command];
    const stdin = options.stdin === undefined ? undefined : typeof options.stdin === 'string' ? Buffer.from(options.stdin) : options.stdin;

    const exec = await this.#engine.json<{ Id: string }>('POST', `/containers/${this.id}/exec`, {
      json: {
        Cmd: cmd,
        Env: Object.entries(options.env ?? {}).map(([key, value]) => `${key}=${value}`),
        WorkingDir: options.cwd ?? this.workdir,
        AttachStdin: stdin !== undefined,
        AttachStdout: true,
        AttachStderr: true,
        Tty: false,
      },
    });
    const started = Date.now();
    const socket = await this.#engine.hijack(`/exec/${exec.Id}/start`, { Detach: false, Tty: false });
    const output = demuxStream(socket, this.#maxOutputBytes);
    if (stdin !== undefined) socket.end(stdin);

    // A safety net in case `timeout` is missing from the image or the stream never ends.
    let timer: NodeJS.Timeout | undefined;
    let timedOut = false;
    if (timeoutSeconds !== undefined) {
      timer = setTimeout(() => {
        timedOut = true;
        socket.destroy();
      }, (timeoutSeconds + 10) * 1000);
    }
    let streams: Awaited<typeof output>;
    try {
      streams = await output;
    } finally {
      if (timer) clearTimeout(timer);
    }

    let exitCode = timedOut ? TIMEOUT_EXIT_CODE : -1;
    if (!timedOut) {
      for (let attempt = 0; attempt < 50; attempt++) {
        const info = await this.#engine.json<{ ExitCode: number | null; Running: boolean }>('GET', `/exec/${exec.Id}/json`);
        if (!info.Running && info.ExitCode !== null) {
          exitCode = info.ExitCode;
          break;
        }
        await sleep(20);
      }
    }
    let stderr = streams.stderr.toString('utf8');
    // GNU timeout exits 124; BusyBox's passes on the signal (143, or 137 after -k).
    const ranOut = timeoutSeconds !== undefined && Date.now() - started >= timeoutSeconds * 1000 - 250;
    if (timeoutSeconds !== undefined && (exitCode === TIMEOUT_EXIT_CODE || (ranOut && (exitCode === 143 || exitCode === 137)))) {
      exitCode = TIMEOUT_EXIT_CODE;
      stderr += `${stderr && !stderr.endsWith('\n') ? '\n' : ''}Stopped after ${timeoutSeconds} seconds.`;
    }
    if (streams.truncated) stderr += `${stderr && !stderr.endsWith('\n') ? '\n' : ''}Output was cut at ${this.#maxOutputBytes} bytes.`;
    return { exitCode, stdout: streams.stdout.toString('utf8'), stderr };
  }

  async spawn(command: string[], options: { cwd?: string; env?: Record<string, string> } = {}): Promise<SandboxProcess> {
    if (command.length === 0) throw new SandboxError('invalid', 'The command is empty.');
    this.#assertRunning();
    const exec = await this.#engine.json<{ Id: string }>('POST', `/containers/${this.id}/exec`, {
      json: {
        Cmd: command,
        Env: Object.entries(options.env ?? {}).map(([key, value]) => `${key}=${value}`),
        WorkingDir: options.cwd ?? this.workdir,
        AttachStdin: true,
        AttachStdout: true,
        AttachStderr: true,
        Tty: false,
      },
    });
    const socket = await this.#engine.hijack(`/exec/${exec.Id}/start`, { Detach: false, Tty: false });
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    demuxInto(socket, stdout, stderr);
    const closed = new Promise<void>((resolve) => {
      socket.once('close', () => resolve());
      socket.once('end', () => resolve());
    });
    const exit = closed.then(async () => {
      for (let attempt = 0; attempt < 50; attempt++) {
        const info = await this.#engine
          .json<{ ExitCode: number | null; Running: boolean }>('GET', `/exec/${exec.Id}/json`)
          .catch(() => ({ ExitCode: -1, Running: false }));
        if (!info.Running && info.ExitCode !== null) return info.ExitCode;
        await sleep(20);
      }
      return -1;
    });
    return {
      // Docker passes stdin through as raw bytes, so the connection is the process's stdin.
      stdin: socket,
      stdout,
      stderr,
      exit,
      kill: async () => {
        socket.end();
        const timer = setTimeout(() => socket.destroy(), 2_000);
        await closed;
        clearTimeout(timer);
      },
    };
  }

  async writeFiles(files: SandboxFile[]): Promise<void> {
    if (files.length === 0) return;
    this.#assertRunning();
    const entries: TarEntryInput[] = [];
    const folders = new Set<string>();
    for (const file of files) {
      const path = this.#resolve(file.path);
      if (path === '/') throw new SandboxError('invalid', 'A file needs a name.');
      const parent = posix.dirname(path);
      if (!file.readOnly) folders.add(parent);
      entries.push({
        path: path.slice(1),
        content: typeof file.content === 'string' ? Buffer.from(file.content) : file.content,
        mode: file.mode ?? (file.readOnly ? 0o640 : 0o644),
        uid: file.readOnly ? 0 : this.#owner.uid,
        gid: this.#owner.gid,
      });
    }
    if (folders.size > 0) {
      const made = await this.exec(['mkdir', '-p', '--', ...folders], { cwd: '/' });
      if (made.exitCode !== 0) throw new SandboxError('invalid', `Could not create folders in the sandbox: ${made.stderr.trim()}`);
    }
    // Docker unpacks the archive itself, so it can write files the sandbox user can't change.
    for (const batch of batches(entries, 64 * 1024 * 1024)) {
      await this.#engine.ok('PUT', `/containers/${this.id}/archive`, {
        query: { path: '/' },
        body: createTar(batch),
        timeoutMs: 5 * 60_000,
      });
    }
  }

  async readFile(path: string): Promise<Uint8Array> {
    this.#assertRunning();
    const absolute = this.#resolve(path);
    let response;
    try {
      response = await this.#engine.ok('GET', `/containers/${this.id}/archive`, { query: { path: absolute }, timeoutMs: 5 * 60_000 });
    } catch (error) {
      if (isSandboxError(error, 'not_found')) throw new SandboxError('not_found', `No file at ${absolute} in the sandbox.`);
      throw error;
    }
    const entry = readTar(response.body).find((item) => item.type === 'file');
    if (!entry) throw new SandboxError('invalid', `${absolute} is not a file.`);
    return entry.content;
  }

  async endpoint(port: number): Promise<string> {
    if (this.#network === 'none') throw new SandboxError('no_network', 'This sandbox has no network, so its ports cannot be reached.');
    if (this.#endpointNetwork) {
      // The worker shares this network with the sandbox: no port was published.
      const address = this.#inspect.NetworkSettings.Networks?.[this.#endpointNetwork]?.IPAddress;
      if (!address) throw new SandboxError('no_network', `The sandbox has no address on the network ${this.#endpointNetwork}.`);
      return `http://${address.includes(':') ? `[${address}]` : address}:${port}`;
    }
    const bindings = this.#inspect.NetworkSettings.Ports?.[`${port}/tcp`];
    const hostPort = bindings?.find((binding) => binding.HostPort)?.HostPort;
    if (!hostPort) throw new SandboxError('invalid', `Port ${port} was not published. List it in create({ ports }).`);
    return `http://${this.#endpointHost}:${hostPort}`;
  }

  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.#stopped = true;
    const response = await this.#engine.request('DELETE', `/containers/${this.id}`, { query: { force: true, v: true } });
    if (response.status >= 400 && response.status !== 404) {
      this.#stopped = false;
      throw new SandboxError('docker_error', `Docker could not remove the sandbox ${this.name}.`, { status: response.status });
    }
  }

  #resolve(path: string): string {
    if (!path) throw new SandboxError('invalid', 'The path is empty.');
    return posix.resolve(this.workdir, path);
  }

  #assertRunning() {
    if (this.#stopped) throw new SandboxError('invalid', 'The sandbox has stopped.');
  }
}

function imageMissing(image: string): SandboxError {
  return new SandboxError(
    'image_missing',
    `The sandbox image ${image} is not on this machine and could not be pulled. Build it with \`pnpm --filter @otterflo/sandbox build:image\`.`,
  );
}

/** `registry:5000/name:tag@sha256:…` to `fromImage` and `tag` for `POST /images/create`. */
function splitImage(image: string): { name: string; tag: string } {
  if (image.includes('@')) {
    const [name = image, digest = ''] = image.split('@');
    return { name, tag: digest };
  }
  const slash = image.lastIndexOf('/');
  const colon = image.lastIndexOf(':');
  if (colon > slash) return { name: image.slice(0, colon), tag: image.slice(colon + 1) };
  return { name: image, tag: 'latest' };
}

function* batches(entries: TarEntryInput[], maxBytes: number): Generator<TarEntryInput[]> {
  let batch: TarEntryInput[] = [];
  let size = 0;
  for (const entry of entries) {
    const length = entry.content?.length ?? 0;
    if (batch.length > 0 && size + length > maxBytes) {
      yield batch;
      batch = [];
      size = 0;
    }
    batch.push(entry);
    size += length;
  }
  if (batch.length > 0) yield batch;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
