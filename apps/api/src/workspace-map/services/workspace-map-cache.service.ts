import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { decodeText } from '../../mcp/lib/paths.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { FileTooLargeError } from '../../storage/lib/storage-http.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import { buildMap, MAX_NOTE_BYTES, noteLines, noteTargets } from '../lib/build-map.js';
import { KeyedDebounce } from '../lib/debounce.js';
import type { CachedMap } from '../lib/map-types.js';
import { WorkspaceMapStorage } from './map-storage.service.js';

/** A workspace's map: a hash of `gen`, `builtAt`, `cursor` and `data` (the map as JSON). */
export const mapKey = (workspaceId: string) => `otterflo:workspace-map:${workspaceId.toLowerCase()}`;
/** Raised by every batch of change events that touches the workspace. */
export const genKey = (workspaceId: string) => `otterflo:workspace-map:gen:${workspaceId.toLowerCase()}`;
const TTL_SECONDS = 7 * 24 * 60 * 60;
/** A rebuild waits for this long without a change… */
export const QUIET_MS = 2_000;
/** …and at most this long after the first change of a burst. */
export const MAX_WAIT_MS = 10_000;
/** A map built this recently is used even when a change has come since: a burst is built once. */
export const MIN_REBUILD_MS = 1_000;
const MEMO_WORKSPACES = 50;
const NOTE_READS_AT_ONCE = 8;

/**
 * Stores a build unless the map there is newer and still valid: a slower build never replaces a
 * newer map. A map whose generation is past the current one (its gen key was lost) is replaced.
 */
const STORE = `
local gen = tonumber(ARGV[1])
local current = tonumber(redis.call('GET', KEYS[2]) or '0')
local existing = tonumber(redis.call('HGET', KEYS[1], 'gen') or '-1')
if existing > gen and existing <= current then return 0 end
redis.call('HSET', KEYS[1], 'gen', ARGV[1], 'builtAt', ARGV[2], 'cursor', ARGV[3], 'data', ARGV[4])
redis.call('EXPIRE', KEYS[1], ARGV[5])
if redis.call('EXISTS', KEYS[2]) == 1 then redis.call('EXPIRE', KEYS[2], ARGV[5]) else redis.call('SET', KEYS[2], ARGV[1], 'EX', ARGV[5]) end
return 1
`;

interface Memo {
  gen: number;
  builtAt: string;
  map: CachedMap;
}

/**
 * Each workspace's map, built from the storage tree and its folder notes and kept in Redis
 * (contracts/workspace-map.md, "How it is kept current"), shared by every API instance, with the
 * parsed map also kept in memory. Change events raise a workspace's generation (`changed`); a read
 * whose map is older builds it again first, and a debounced rebuild keeps cached maps current.
 */
@Injectable()
export class WorkspaceMapCache implements OnApplicationShutdown {
  private readonly logger = new Logger(WorkspaceMapCache.name);
  private readonly memo = new Map<string, Memo>();
  private readonly building = new Map<string, Promise<CachedMap>>();
  private readonly debounce = new KeyedDebounce((workspaceId) => void this.rebuildIfCached(workspaceId), QUIET_MS, MAX_WAIT_MS);

  constructor(
    private readonly redisService: RedisService,
    private readonly storage: WorkspaceMapStorage,
  ) {}

  onApplicationShutdown(): void {
    this.debounce.clear();
  }

  private get redis() {
    return this.redisService.client;
  }

  /** The workspace's map, as current as the debounce allows. */
  async get(id: string): Promise<CachedMap> {
    const workspaceId = id.toLowerCase();
    let meta: [string | null, string | null];
    let current: number;
    try {
      const replies = await this.redis.multi().hmget(mapKey(workspaceId), 'gen', 'builtAt').get(genKey(workspaceId)).exec();
      meta = (replies?.[0]?.[1] as [string | null, string | null] | undefined) ?? [null, null];
      current = Number((replies?.[1]?.[1] as string | null | undefined) ?? 0);
    } catch (error) {
      // Redis is down: what this instance has, else a build that isn't cached.
      this.logger.warn(`Workspace map: Redis unavailable (${error instanceof Error ? error.message : String(error)})`);
      return this.memo.get(workspaceId)?.map ?? this.buildOnce(workspaceId);
    }
    const [gen, builtAt] = meta;
    if (gen !== null && builtAt !== null) {
      const recent = Date.now() - Date.parse(builtAt) < MIN_REBUILD_MS;
      if (Number(gen) === current || recent) {
        const known = this.memo.get(workspaceId);
        if (known && known.gen === Number(gen) && known.builtAt === builtAt) return known.map;
        const loaded = await this.load(workspaceId);
        if (loaded) return loaded.map;
      }
    }
    return this.buildOnce(workspaceId);
  }

  /** Change events touched these workspaces: their maps are out of date, and rebuilt after a quiet spell. */
  async changed(workspaceIds: Iterable<string>): Promise<void> {
    const ids = [...new Set([...workspaceIds].map((id) => id.toLowerCase()))];
    if (!ids.length) return;
    const pipeline = this.redis.pipeline();
    for (const id of ids) pipeline.incr(genKey(id)).expire(genKey(id), TTL_SECONDS);
    const results = await pipeline.exec();
    const failed = results?.find(([error]) => error);
    if (failed?.[0]) throw failed[0];
    for (const id of ids) this.debounce.touch(id);
  }

  /** The map from Redis, into memory. Null when it isn't there or can't be read. */
  private async load(workspaceId: string): Promise<Memo | null> {
    try {
      const [gen, builtAt, data] = await this.redis.hmget(mapKey(workspaceId), 'gen', 'builtAt', 'data');
      if (gen === null || builtAt === null || data === null) return null;
      const map = JSON.parse(data) as CachedMap;
      if (map.format !== 1) return null;
      const memo = { gen: Number(gen), builtAt, map };
      this.remember(workspaceId, memo);
      return memo;
    } catch (error) {
      this.logger.warn(`Workspace map ${workspaceId}: the cached map can't be read (${error instanceof Error ? error.message : String(error)})`);
      return null;
    }
  }

  private remember(workspaceId: string, memo: Memo): void {
    this.memo.delete(workspaceId);
    this.memo.set(workspaceId, memo);
    while (this.memo.size > MEMO_WORKSPACES) this.memo.delete(this.memo.keys().next().value!);
  }

  private async rebuildIfCached(workspaceId: string): Promise<void> {
    try {
      if (!(await this.redis.exists(mapKey(workspaceId)))) return;
      await this.buildOnce(workspaceId);
    } catch (error) {
      this.logger.warn(`Workspace map ${workspaceId}: rebuild failed (${error instanceof Error ? error.message : String(error)})`);
    }
  }

  /** One build at a time per workspace on this instance; callers meanwhile get the same one. */
  buildOnce(workspaceId: string): Promise<CachedMap> {
    const running = this.building.get(workspaceId);
    if (running) return running;
    const build = this.build(workspaceId).finally(() => this.building.delete(workspaceId));
    this.building.set(workspaceId, build);
    return build;
  }

  private async build(workspaceId: string): Promise<CachedMap> {
    // The generation before the tree is read: a change the read may have missed raises it after.
    const gen = Number((await this.redis.get(genKey(workspaceId)).catch(() => null)) ?? 0);
    const previous = this.memo.get(workspaceId)?.map ?? (await this.load(workspaceId))?.map ?? null;
    const session = await this.storage.forMap(workspaceId);
    const tree = await session.tree();
    const map = buildMap({ workspaceId, cursor: tree.cursor, nodes: tree.nodes });
    await this.readNotes(session, map, previous);
    try {
      await this.redis.eval(STORE, 2, mapKey(workspaceId), genKey(workspaceId), String(gen), map.builtAt, map.cursor, JSON.stringify(map), String(TTL_SECONDS));
    } catch (error) {
      this.logger.warn(`Workspace map ${workspaceId}: not cached (${error instanceof Error ? error.message : String(error)})`);
    }
    this.remember(workspaceId, { gen, builtAt: map.builtAt, map });
    return map;
  }

  /**
   * Fills in the notes' lines: the shallowest folders' first, at most MAX_NOTES. A note whose file
   * is the version the previous map read keeps its lines; one that can't be read is left out.
   */
  private async readNotes(session: StorageSession, map: CachedMap, previous: CachedMap | null): Promise<void> {
    const targets = new Set(noteTargets(map).map((folder) => folder.id));
    const jobs = Object.values(map.folders).filter((folder) => {
      if (!folder.note) return false;
      if (targets.has(folder.id)) return true;
      folder.note = null;
      return false;
    });
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const folder = jobs[next++]!;
        const note = folder.note!;
        const before = previous?.folders[folder.id]?.note;
        if (before && before.nodeId === note.nodeId && before.version !== null && before.version === note.version) {
          note.lines = before.lines;
          continue;
        }
        try {
          const content = await session.readContent(note.nodeId, undefined, { maxBytes: MAX_NOTE_BYTES });
          const text = decodeText(content.bytes);
          note.lines = text === null ? [] : noteLines(text, undefined, undefined, folder.name);
        } catch (error) {
          if (!(error instanceof FileTooLargeError)) {
            this.logger.debug(`Workspace map ${map.workspaceId}: ${folder.path}/${note.file} not read (${error instanceof Error ? error.message : String(error)})`);
          }
          note.lines = [];
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(NOTE_READS_AT_ONCE, jobs.length) }, worker));
    for (const folder of jobs) if (folder.note && !folder.note.lines.length) folder.note = null;
  }
}
