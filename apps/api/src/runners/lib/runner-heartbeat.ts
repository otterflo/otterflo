// The heartbeat fields run locations added (contracts/run-locations.md, "Fields and events" and
// "Health"), each cleaned, never refused: a runner older or newer than the API may send more or
// less. Never a credential. Framework-free.

/** A Mac's own word on whether it is about to be away: sent as macOS announces sleep, or the app quits. */
export const MAC_STATES = ['awake', 'sleeping', 'quitting'] as const;
export type MacState = (typeof MAC_STATES)[number];

export interface MacPower {
  source: 'ac' | 'battery';
  batteryPercent: number | null;
  keepingAwake: boolean;
}

export interface RunnerHealth {
  docker: 'ok' | 'down' | null;
  runtime: 'runc' | 'runsc' | null;
  view: 'fuse' | 'copy' | null;
  sessions: boolean;
  diskFreeMb: number | null;
  memoryFreeMb: number | null;
  images: Record<string, 'ready' | 'pulling' | 'missing'>;
}

const record = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const oneOf = <T extends string>(value: unknown, options: readonly T[]): T | null => (typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : null);
const whole = (value: unknown, max: number): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max ? value : null);

export function cleanMacState(value: unknown): MacState | null {
  return oneOf(value, MAC_STATES);
}

export function cleanPower(value: unknown): MacPower | null {
  const sent = record(value);
  const source = oneOf(sent?.source, ['ac', 'battery'] as const);
  if (!sent || !source) return null;
  return { source, batteryPercent: whole(sent.batteryPercent, 100), keepingAwake: sent.keepingAwake === true };
}

const HARNESS = /^[a-z0-9][a-z0-9_.-]{0,63}$/;

/** A server's health: what it reports of Docker, its runtime, the view, free space and its images. */
export function cleanHealth(value: unknown): RunnerHealth | null {
  const sent = record(value);
  if (!sent) return null;
  const images: RunnerHealth['images'] = {};
  const reported = record(sent.images) ?? {};
  for (const [harness, state] of Object.entries(reported).slice(0, 50)) {
    const image = oneOf(state, ['ready', 'pulling', 'missing'] as const);
    if (HARNESS.test(harness) && image) images[harness] = image;
  }
  return {
    docker: oneOf(sent.docker, ['ok', 'down'] as const),
    runtime: oneOf(sent.runtime, ['runc', 'runsc'] as const),
    view: oneOf(sent.view, ['fuse', 'copy'] as const),
    sessions: sent.sessions === true,
    diskFreeMb: whole(sent.diskFreeMb, 1_000_000_000),
    memoryFreeMb: whole(sent.memoryFreeMb, 100_000_000),
    images,
  };
}

// --- a person's own server (contracts/run-locations.md, "Two kinds") -------------------------

/** The agents a personal server runs: the person's own CLIs, signed in on it. */
export const SERVER_HARNESSES: readonly string[] = ['claude-code', 'codex'];
export const ROUTINES_NEVER_ON_A_SERVER = "Routines never run on someone's own server. They run in Otterflo cloud or on one of the workspace's runners.";
export const SERVERS_ARE_STARTED_BY_PEOPLE = 'Only you can send work to your server, from Otterflo itself.';
export const ONLY_YOUR_OWN_SERVER = 'You can send work only to your own server.';
export const serverRemovedMessage = (name: string) => `${name} was removed, so this run ended.`;
/** "Claude Code on alex-server isn't signed in. Run `sudo otterflo-runner sign-in claude` there." */
export const serverSignedOutMessage = (agentName: string, harness: string, serverName: string) =>
  `${agentName} on ${serverName} isn't signed in. Run \`sudo otterflo-runner sign-in ${harness === 'codex' ? 'codex' : 'claude'}\` there.`;

// --- releases (contracts/run-locations.md, "Install" and "Updates") ----------------------------

export interface RunnerRelease {
  version: string;
  assets: Array<{ arch: string; url: string; sha256: string }>;
  signature: string | null;
}

const VERSION = /^[0-9A-Za-z.+-]{1,40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const SIGNATURE = /^[A-Za-z0-9+/=]{16,200}$/;

/**
 * A release document from the feed, checked for its shape only: Otterflo's release key signs it,
 * and the runner and the install script check that signature (apps/runner/src/cli/release.rs).
 * Null for anything that doesn't fit.
 */
export function cleanRelease(value: unknown): (RunnerRelease & { minVersion: string | null }) | null {
  const sent = record(value);
  if (!sent || typeof sent.version !== 'string' || !VERSION.test(sent.version) || !Array.isArray(sent.assets)) return null;
  const assets: RunnerRelease['assets'] = [];
  for (const asset of sent.assets) {
    const one = record(asset);
    const arch = oneOf(one?.arch, ['x86_64', 'arm64'] as const);
    const url = typeof one?.url === 'string' && /^https?:\/\/\S{1,2000}$/.test(one.url) ? one.url : null;
    const sha256 = typeof one?.sha256 === 'string' && SHA256.test(one.sha256) ? one.sha256 : null;
    if (!arch || !url || !sha256 || assets.some((known) => known.arch === arch)) return null;
    assets.push({ arch, url, sha256 });
  }
  if (!assets.length) return null;
  const signature = typeof sent.signature === 'string' && SIGNATURE.test(sent.signature) ? sent.signature : null;
  const minVersion = typeof sent.minVersion === 'string' && VERSION.test(sent.minVersion) ? sent.minVersion : null;
  return { version: sent.version, assets, signature, minVersion };
}

/**
 * Orders two runner versions as releases do (`0.4.0`, `0.10.1`, `2027.1.0`, `0.5.0-beta.2`): dotted
 * parts compared as numbers where they are numbers, a pre-release (`-…`) before its release, and
 * build data (`+…`) ignored. Negative when `a` is older.
 */
export function compareVersions(a: string, b: string): number {
  const split = (version: string) => {
    const [main = '', pre = ''] = version.split('+')[0]!.split(/-(.*)/s);
    return { main: main.split('.'), pre: pre ? pre.split('.') : [] };
  };
  const part = (x: string | undefined, y: string | undefined): number => {
    if (x === y) return 0;
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x) ? Number(x) : null;
    const ny = /^\d+$/.test(y) ? Number(y) : null;
    if (nx !== null && ny !== null) return nx - ny;
    if (nx !== null) return -1;
    if (ny !== null) return 1;
    return x < y ? -1 : 1;
  };
  const left = split(a);
  const right = split(b);
  for (let i = 0; i < Math.max(left.main.length, right.main.length); i++) {
    const order = part(left.main[i] ?? '0', right.main[i] ?? '0');
    if (order) return order;
  }
  if (!left.pre.length || !right.pre.length) return left.pre.length ? -1 : right.pre.length ? 1 : 0;
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
    const order = part(left.pre[i], right.pre[i]);
    if (order) return order;
  }
  return 0;
}

/** Whether a runner is older than the oldest release this server takes work from. Unknown versions aren't refused. */
export function belowMinVersion(version: string | null | undefined, minVersion: string | null | undefined): boolean {
  return !!version && !!minVersion && compareVersions(version, minVersion) < 0;
}

/** What the work poll says to a runner that is too old (contracts/run-locations.md, "Updates"). */
export const updateRequiredMessage = (name: string, version: string, minVersion: string) =>
  `${name} runs otterflo-runner ${version}, and this Otterflo server gives work only to ${minVersion} or later. Update it: run \`sudo otterflo-runner update\` there.`;
