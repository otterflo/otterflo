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
/** Label on a sandbox's own network, next to the sandbox's labels. */
export const RUN_NETWORK_LABEL = 'dev.otterflo.sandbox.network';
export const DEFAULT_EGRESS_NETWORK = 'otterflo-sandbox-egress';
export const DEFAULT_LIMITS: Required<SandboxLimits> = { cpus: 2, memoryMb: 2048, pids: 512 };
/**
 * A kept sandbox (`DockerSandbox.keep`) is renamed `<name>-kept-<until, ms since the epoch>`:
 * Docker can't change a container's labels once it exists, but it can change its name.
 */
const KEPT_NAME = /^\/?(.+)-kept-(\d+)$/;

/**
 * The size of the folders the sandbox user can write, in MiB: `/workspace` and `home` (owned by
 * `owner`, the sandbox images' `agent` user), `/tmp`, `/var/tmp`, and `/run/lock` (1 MiB; Debian's
 * `/var/lock` points there). Each is a tmpfs volume of its own, removed with the sandbox, and what
 * it holds counts toward the sandbox's memory limit. In the sandbox images (docker/Dockerfile)
 * these are the only folders on the container's own filesystem the sandbox user can write, and
 * Docker's `/dev/shm` is 64 MiB, so a run can't fill the Docker host's disk. An image whose user
 * can write elsewhere, such as one that runs as root, is not bounded by this.
 */
export interface SandboxDisk {
  workspaceMb: number;
  tmpMb: number;
  /** The sandbox user's home. Docker doesn't copy the image's home into the volume; `/etc/skel` is copied in when the sandbox starts. */
  homeMb?: number;
  varTmpMb?: number;
  home?: string;
  owner?: { uid: number; gid: number };
}

export const DEFAULT_DISK: Required<SandboxDisk> = {
  workspaceMb: 1024,
  tmpMb: 512,
  homeMb: 512,
  varTmpMb: 128,
  home: '/home/agent',
  owner: { uid: 1000, gid: 1000 },
};

const DEFAULT_MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
/** The largest file `readFile` reads unless told otherwise. */
export const DEFAULT_MAX_READ_BYTES = 128 * 1024 * 1024;
/** Room for the tar headers around a file Docker sends back. */
const TAR_OVERHEAD_BYTES = 64 * 1024;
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
  /** The size of `/workspace` and `/tmp`. Default `DEFAULT_DISK`; `false` leaves the image's own folders. */
  disk?: SandboxDisk | false;
  /** The bridge network for `egress` sandboxes. Created when missing, with traffic between containers off. */
  egressNetwork?: string;
  /**
   * Gives each sandbox an internal network of its own (no route out), made with the sandbox and
   * removed with it. `internal` sandboxes join only it; `egress` sandboxes join it next to the
   * egress network. Without it, `internal` isn't offered.
   */
  runNetworks?: RunNetworks;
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

/** A network per sandbox, and who else is on it. */
export interface RunNetworks {
  /**
   * Containers (by name or id) that join each sandbox's network, with the name the sandbox
   * reaches them by: the MCP gateway (`mcp.otterflo.internal`) and the worker's model proxy
   * (`models.otterflo.internal`). Nothing else is on it, so sandboxes can't reach each other.
   */
  attach: { container: string; alias: string }[];
  /**
   * The container this worker runs in, when it is one of `attach`. The worker then reaches the
   * sandbox's ports through the network, and none is published on the Docker host.
   */
  worker?: string;
  /** Where each network's /28 subnet comes from. Default `10.213.0.0/16` (4096 networks). */
  subnets?: string;
}

export const DEFAULT_RUN_SUBNETS = '10.213.0.0/16';
/** Each run network is a /28: the bridge, the sandbox and the containers that join it. */
const RUN_SUBNET_PREFIX = 28;
const SUBNET_ATTEMPTS = 16;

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
 * Sandboxes as Docker containers, one per run, through the Docker Engine API. With
 * `runNetworks`, each one also gets a network of its own, removed with it.
 *
 * The worker needs the Docker socket (in development and on a self-hosted install). Access to
 * the socket is root on the Docker host, so run the worker on a machine set aside for it
 * (docs/development.md, "The Docker socket").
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
    const runNetworks = this.#options.runNetworks;
    if (network === 'internal' && !runNetworks) {
      throw new SandboxError('no_network', 'There is no internal sandbox network on this server. Set runNetworks, or use network "egress".');
    }
    // Ports on a run's network can't be published on the Docker host: the worker joins the network instead.
    const viaNetwork = network !== 'none' && !!runNetworks?.worker;
    if (network === 'internal' && ports.length > 0 && !viaNetwork) {
      throw new SandboxError('no_network', "The worker can't reach ports on the sandbox's network. Set runNetworks.worker to the worker's container.");
    }
    for (const port of ports) {
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SandboxError('invalid', `${port} is not a port.`);
    }
    const limits = { ...DEFAULT_LIMITS, ...this.#options.limits, ...options.limits };
    const name = `${this.#options.namePrefix ?? 'otterflo-sandbox-'}${randomUUID().slice(0, 13)}`;
    const labels = { ...options.labels, [SANDBOX_LABEL]: '1' };

    await this.#ensureImage(image);
    const egress = network === 'egress' ? await this.#ensureEgressNetwork() : null;
    // The sandbox's own network, named like the sandbox, with the gateway and the worker on it.
    const runNetwork = network !== 'none' && runNetworks ? await this.#createRunNetwork(name, labels, runNetworks) : null;
    const removeRunNetwork = () => (runNetwork ? this.#removeNetwork(runNetwork) : Promise.resolve());
    const networkName = egress ?? runNetwork ?? 'none';
    // Ports are published only when the worker doesn't share a network with the sandbox.
    const publish = ports.length > 0 && !viaNetwork;

    const memory = Math.round(limits.memoryMb * 1024 * 1024);
    const publishAddress = this.#options.publishAddress ?? '127.0.0.1';
    const disk = this.#options.disk === false ? null : { ...DEFAULT_DISK, ...this.#options.disk };
    let created: { Id: string };
    try {
      created = await this.engine.json<{ Id: string }>('POST', '/containers/create', {
        query: { name },
        json: {
          Image: image,
          ...(this.#options.command ? { Cmd: this.#options.command } : {}),
          Env: Object.entries(options.env ?? {}).map(([key, value]) => `${key}=${value}`),
          Labels: { ...labels, 'dev.otterflo.sandbox.created': new Date().toISOString() },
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
            // Volumes, not HostConfig.Tmpfs: Docker's archive API (writeFiles, readFile) can't reach a tmpfs mount.
            ...(disk ? { Mounts: diskMounts(disk, labels) } : {}),
          },
        },
      });
    } catch (error) {
      await removeRunNetwork().catch(() => undefined);
      throw error;
    }

    try {
      // An egress sandbox also joins its own network, for the MCP endpoint and the model proxy.
      if (egress && runNetwork) {
        await this.engine.ok('POST', `/networks/${encodeURIComponent(runNetwork)}/connect`, { json: { Container: created.Id } });
      }
      await this.engine.ok('POST', `/containers/${created.Id}/start`);
      const inspect = await this.engine.json<ContainerInspect>('GET', `/containers/${created.Id}/json`);
      const sandbox = new DockerSandbox(this.engine, inspect, {
        endpointHost: this.#options.endpointHost ?? '127.0.0.1',
        ...(viaNetwork && runNetwork ? { endpointNetwork: runNetwork } : {}),
        maxOutputBytes: this.#options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES,
        network,
        // Images without a working directory report it as an empty string.
        workdir: options.workdir || inspect.Config.WorkingDir || '/',
        onStop: removeRunNetwork,
      });
      await sandbox.prepare();
      return sandbox;
    } catch (error) {
      await this.engine.request('DELETE', `/containers/${created.Id}`, { query: { force: true, v: true } }).catch(() => undefined);
      await removeRunNetwork().catch(() => undefined);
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
   * stopped mid-run, and their networks. A kept sandbox (`DockerSandbox.keep`) stays until its
   * time is up. Returns how many sandboxes were removed.
   */
  async removeStale(olderThanMs: number): Promise<number> {
    const cutoff = Date.now() - olderThanMs;
    return this.#remove({}, (created) => created <= cutoff);
  }

  /**
   * Removes the sandbox containers that carry all of `labels`, such as every sandbox a worker
   * started (`dev.otterflo.worker`) or the one of a run (`dev.otterflo.run`), and their networks.
   * A kept sandbox (`DockerSandbox.keep`) stays until its time is up. Returns how many sandboxes
   * were removed.
   */
  async removeWhere(labels: Record<string, string>): Promise<number> {
    if (Object.keys(labels).length === 0) throw new SandboxError('invalid', 'Name at least one label, so this never removes every sandbox.');
    return this.#remove(labels, () => true);
  }

  /**
   * Removes the kept sandboxes whose time is up (`DockerSandbox.keep`), whoever kept them, and
   * their networks. Their worker removes them on time unless it stopped meanwhile. Returns how
   * many sandboxes were removed.
   */
  async removeExpiredKept(): Promise<number> {
    return this.#remove({}, () => false);
  }

  /**
   * `due` says, from when it was created (ms since the epoch), whether to remove a sandbox or
   * network. A kept sandbox goes by its own time instead: left alone (with its network) until
   * then, removed after.
   */
  async #remove(labels: Record<string, string>, due: (createdMs: number) => boolean): Promise<number> {
    const filters = JSON.stringify({ label: [`${SANDBOX_LABEL}=1`, ...Object.entries(labels).map(([key, value]) => `${key}=${value}`)] });
    const containers = await this.engine.json<{ Id: string; Created: number; Names?: string[] }[]>('GET', '/containers/json', {
      query: { all: true, filters },
    });
    const now = Date.now();
    // Run networks are named like their sandbox was before it was kept.
    const keptNetworks = new Set<string>();
    const expiredNetworks = new Set<string>();
    let removed = 0;
    for (const container of containers) {
      const kept = keptUntil(container.Names);
      if (kept && kept.until > now) {
        keptNetworks.add(kept.name);
        continue;
      }
      if (kept) expiredNetworks.add(kept.name);
      else if (!due(container.Created * 1000)) continue;
      const response = await this.engine.request('DELETE', `/containers/${container.Id}`, { query: { force: true, v: true } });
      if (response.status < 400 || response.status === 404) removed++;
    }
    // Run networks carry the same labels. The egress network has only the sandbox label, so it stays.
    if (this.#options.runNetworks) {
      const networks = await this.engine.json<{ Name: string; Created: string; Labels?: Record<string, string> }[]>('GET', '/networks', { query: { filters } });
      for (const network of networks) {
        if (network.Labels?.[RUN_NETWORK_LABEL] !== '1' || keptNetworks.has(network.Name)) continue;
        if (!expiredNetworks.has(network.Name) && !due(Date.parse(network.Created))) continue;
        await this.#removeNetwork(network.Name).catch(() => undefined);
      }
    }
    return removed;
  }

  /** Makes a sandbox's own network and attaches the gateway and the worker to it. Returns its name. */
  async #createRunNetwork(name: string, labels: Record<string, string>, runNetworks: RunNetworks): Promise<string> {
    const subnets = subnetPool(runNetworks.subnets ?? DEFAULT_RUN_SUBNETS);
    let created = false;
    for (let attempt = 0; attempt < SUBNET_ATTEMPTS && !created; attempt++) {
      const response = await this.engine.request('POST', '/networks/create', {
        json: {
          Name: name,
          Driver: 'bridge',
          Internal: true,
          CheckDuplicate: true,
          IPAM: { Driver: 'default', Config: [{ Subnet: subnets.pick() }] },
          Labels: { ...labels, [RUN_NETWORK_LABEL]: '1' },
          Options: { 'com.docker.network.bridge.enable_icc': 'true' },
        },
      });
      if (response.status < 400) created = true;
      // Another network has that subnet: try another one.
      else if (!/overlap/i.test(response.body.toString('utf8'))) {
        throw new SandboxError('docker_error', `Docker could not create the sandbox network ${name}.`, { status: response.status });
      }
    }
    if (!created) throw new SandboxError('no_network', `Docker found no free subnet for the sandbox network in ${runNetworks.subnets ?? DEFAULT_RUN_SUBNETS}.`);
    try {
      for (const { container, alias } of runNetworks.attach) {
        const joined = await this.engine.request('POST', `/networks/${encodeURIComponent(name)}/connect`, {
          json: { Container: container, EndpointConfig: { Aliases: [alias] } },
        });
        if (joined.status >= 400) {
          const why = joined.status === 404 ? 'it is not running' : `Docker answered ${joined.status}`;
          throw new SandboxError('no_network', `Could not attach ${container} to the sandbox network (${why}). Sandboxes reach it as ${alias}.`, {
            status: joined.status,
          });
        }
      }
    } catch (error) {
      await this.#removeNetwork(name).catch(() => undefined);
      throw error;
    }
    return name;
  }

  /** Disconnects whatever is still on a network, then removes it. */
  async #removeNetwork(name: string): Promise<void> {
    const found = await this.engine.request('GET', `/networks/${encodeURIComponent(name)}`);
    if (found.status === 404) return;
    if (found.status >= 400) throw new SandboxError('docker_error', `Docker could not read the network ${name}.`, { status: found.status });
    const { Containers } = JSON.parse(found.body.toString('utf8') || '{}') as { Containers?: Record<string, unknown> | null };
    for (const container of Object.keys(Containers ?? {})) {
      await this.engine.request('POST', `/networks/${encodeURIComponent(name)}/disconnect`, { json: { Container: container, Force: true } });
    }
    const deleted = await this.engine.request('DELETE', `/networks/${encodeURIComponent(name)}`);
    if (deleted.status >= 400 && deleted.status !== 404) {
      throw new SandboxError('docker_error', `Docker could not remove the network ${name}.`, { status: deleted.status });
    }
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
  readonly #onStop: (() => Promise<void>) | undefined;
  #owner = { uid: 0, gid: 0 };
  #stopped = false;

  constructor(
    engine: DockerEngine,
    inspect: ContainerInspect,
    options: {
      endpointHost: string;
      endpointNetwork?: string;
      maxOutputBytes: number;
      network: SandboxNetwork;
      workdir: string;
      /** After the container is gone: removes the sandbox's own network. */
      onStop?: () => Promise<void>;
    },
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
    this.#onStop = options.onStop;
  }

  /**
   * Learns the sandbox user's ids and makes sure the workdir exists. A home that is a volume of
   * its own starts empty, so it gets the image's skeleton (`/etc/skel`): its dotfiles.
   */
  async prepare(): Promise<void> {
    const script = 'id -u && id -g && mkdir -p -- "$1" && { [ ! -d /etc/skel ] || cp -an /etc/skel/. "$HOME"/ 2>/dev/null || true; }';
    const result = await this.exec(['sh', '-c', script, 'sh', this.workdir], { cwd: '/' });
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
    return { exitCode, stdout: streams.stdout.toString('utf8'), stderr, ...(streams.truncated ? { truncated: true } : {}) };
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

  async readFile(path: string, options: { maxBytes?: number } = {}): Promise<Uint8Array> {
    this.#assertRunning();
    const absolute = this.#resolve(path);
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_READ_BYTES;
    let response;
    try {
      // Docker sends the file as a tar archive, all of it, so the read stops past the limit.
      response = await this.#engine.ok('GET', `/containers/${this.id}/archive`, {
        query: { path: absolute },
        timeoutMs: 5 * 60_000,
        maxBytes: maxBytes + TAR_OVERHEAD_BYTES,
      });
    } catch (error) {
      if (isSandboxError(error, 'not_found')) throw new SandboxError('not_found', `No file at ${absolute} in the sandbox.`);
      if (isSandboxError(error, 'too_large')) throw new SandboxError('too_large', `${absolute} is larger than ${formatMiB(maxBytes)}.`);
      throw error;
    }
    const entry = readTar(response.body).find((item) => item.type === 'file');
    if (!entry) throw new SandboxError('invalid', `${absolute} is not a file.`);
    if (entry.content.length > maxBytes) throw new SandboxError('too_large', `${absolute} is larger than ${formatMiB(maxBytes)}.`);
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

  /**
   * Keeps the sandbox until `until`, such as when its changed files could not be saved: the
   * provider's clean-ups (`removeWhere`, `removeStale`) leave it and its network alone until then,
   * and `removeExpiredKept` removes it after. It is renamed `<name>-kept-<until>`. Calling
   * `stop` still removes it at once.
   */
  async keep(until: Date): Promise<void> {
    this.#assertRunning();
    const name = `${this.name}-kept-${until.getTime()}`;
    const response = await this.#engine.request('POST', `/containers/${this.id}/rename`, { query: { name } });
    if (response.status >= 400) {
      throw new SandboxError('docker_error', `Docker could not mark the sandbox ${this.name} as kept.`, { status: response.status });
    }
  }

  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.#stopped = true;
    const response = await this.#engine.request('DELETE', `/containers/${this.id}`, { query: { force: true, v: true } });
    if (response.status >= 400 && response.status !== 404) {
      this.#stopped = false;
      throw new SandboxError('docker_error', `Docker could not remove the sandbox ${this.name}.`, { status: response.status });
    }
    await this.#onStop?.();
  }

  #resolve(path: string): string {
    if (!path) throw new SandboxError('invalid', 'The path is empty.');
    return posix.resolve(this.workdir, path);
  }

  #assertRunning() {
    if (this.#stopped) throw new SandboxError('invalid', 'The sandbox has stopped.');
  }
}

/** The make target that builds one of our sandbox images (docker/Dockerfile), by its tag. */
export function imageTarget(image: string): string | null {
  const match = /^otterflo-sandbox:(opencode|claude-code|codex)-[^:@/]+$/.exec(image);
  if (!match) return null;
  return match[1] === 'opencode' ? 'make sandbox-image' : `make sandbox-image-${match[1]}`;
}

function imageMissing(image: string): SandboxError {
  const target = imageTarget(image);
  const how = target ? `Build it from the repository root with \`${target}\`.` : 'Build it, or pull it, on the Docker host.';
  return new SandboxError('image_missing', `The sandbox image ${image} is not on this machine and could not be pulled. ${how}`);
}

/** The name a kept sandbox had, and until when it is kept (ms since the epoch). */
function keptUntil(names: string[] | undefined): { name: string; until: number } | null {
  for (const name of names ?? []) {
    const match = KEPT_NAME.exec(name);
    if (match) return { name: match[1] as string, until: Number(match[2]) };
  }
  return null;
}

/** The tmpfs volumes for every folder the sandbox user can write, removed with the sandbox (they are anonymous). */
function diskMounts(disk: Required<SandboxDisk>, labels: Record<string, string>): Record<string, unknown>[] {
  const volume = (target: string, options: string) => ({
    Type: 'volume',
    Target: target,
    VolumeOptions: { Labels: labels, DriverConfig: { Name: 'local', Options: { type: 'tmpfs', device: 'tmpfs', o: options } } },
  });
  const megabytes = (value: number) => `${Math.max(1, Math.round(value))}m`;
  const owned = `uid=${disk.owner.uid},gid=${disk.owner.gid}`;
  return [
    volume('/workspace', `size=${megabytes(disk.workspaceMb)},${owned},mode=0755`),
    volume(disk.home, `size=${megabytes(disk.homeMb)},${owned},mode=0700`),
    volume('/tmp', `size=${megabytes(disk.tmpMb)},mode=1777`),
    volume('/var/tmp', `size=${megabytes(disk.varTmpMb)},mode=1777`),
    volume('/run/lock', 'size=1m,mode=1777'),
  ];
}

function formatMiB(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.round(bytes / 1024 / 1024)} MiB` : `${Math.round(bytes / 1024)} KiB`;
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

/** Random /28 subnets inside an IPv4 range such as `10.213.0.0/16`. */
export function subnetPool(cidr: string): { pick(): string } {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(cidr.trim());
  const octets = match ? match.slice(1, 5).map(Number) : [];
  const prefix = match ? Number(match[5]) : NaN;
  if (!match || octets.some((octet) => octet > 255) || !(prefix >= 8 && prefix <= RUN_SUBNET_PREFIX)) {
    throw new SandboxError('invalid', `${cidr} is not an IPv4 range of /8 to /${RUN_SUBNET_PREFIX}, such as ${DEFAULT_RUN_SUBNETS}.`);
  }
  const base = ((octets[0]! << 24) | (octets[1]! << 16) | (octets[2]! << 8) | octets[3]!) >>> 0;
  const start = (base & (~0 << (32 - prefix))) >>> 0;
  const blocks = 2 ** (RUN_SUBNET_PREFIX - prefix);
  const size = 2 ** (32 - RUN_SUBNET_PREFIX);
  return {
    pick() {
      const address = (start + Math.floor(Math.random() * blocks) * size) >>> 0;
      return `${address >>> 24}.${(address >>> 16) & 255}.${(address >>> 8) & 255}.${address & 255}/${RUN_SUBNET_PREFIX}`;
    },
  };
}
