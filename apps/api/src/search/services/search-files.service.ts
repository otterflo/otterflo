import { Injectable, Logger } from '@nestjs/common';
import { isUuid } from '../../common/lib/ids.js';
import { indexedDocumentFormat, LIMITS as DOCUMENT_LIMITS } from '../../documents/lib/formats.js';
import { DocumentWorkers } from '../../documents/services/document-workers.service.js';
import { decodeText } from '../../mcp/lib/paths.js';
import { FileTooLargeError, StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import { type ChangeEventRef, indexedFile, isTaskPath, MAX_CONTENT_BYTES, readsContent } from '../lib/files.js';
import { grepColumns, type GrepRead, grepReadOf } from '../lib/grep-text.js';
import { isGoneRow, SearchIndexService } from './search-index.service.js';
import { SearchStorageService } from './search-storage.service.js';
import { isPrivateRootId } from '../../chats/lib/chat-files.js';

/** Files read at once. */
const READ_CONCURRENCY = 8;

/** What grep reads of a file whose bytes were read: nothing when it is too large or binary by its type. */
const grepReadFor = (node: StorageNode, bytes: Uint8Array): GrepRead | null => (readsContent(node) ? grepReadOf(bytes) : null);

/** The node is gone, or out of the index token's reach (a root that went). */
export const isGone = (error: unknown) => error instanceof StorageError && (error.status === 404 || error.status === 403);

async function inBatches<T>(items: T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(work));
}

/**
 * Files and task files in the search index, kept in step with the storage service: from change
 * events (SearchFilesConsumer) and from backfills. A file is always indexed as storage has it
 * when the work is done, never as an event says, so events can be applied in any order.
 */
@Injectable()
export class SearchFilesService {
  private readonly logger = new Logger(SearchFilesService.name);

  constructor(
    private readonly index: SearchIndexService,
    private readonly storage: SearchStorageService,
    private readonly documents: DocumentWorkers,
  ) {}

  /** Applies one storage change event. */
  async applyEvent(event: ChangeEventRef): Promise<void> {
    if (!isUuid(event.nodeId) || !isUuid(event.workspaceId)) return;
    const seq = Number.isSafeInteger(event.seq) ? event.seq : null;
    try {
      if (event.nodeKind === 'folder') {
        // A folder's files move, go or come back with it, without events of their own.
        if (!isUuid(event.rootId)) return;
        if (event.kind === 'rename' || event.kind === 'move' || event.kind === 'restore') {
          try {
            await this.reconcile(event.workspaceId, event.rootId, event.nodeId, seq);
          } finally {
            // Also when it had gone on from there: the change that took it on is read next.
            await this.forgetLeft(event.workspaceId, event.fromRootId, seq);
          }
        } else if (event.kind === 'delete' && typeof event.path === 'string') {
          await this.folderDeleted(event.workspaceId, event.rootId, event.path, seq);
        }
        return;
      }
      const session = await this.storage.forIndex(event.workspaceId);
      const node = await session.node(event.nodeId);
      if (!node || node.kind !== 'file') {
        await this.index.removeNodes([event.nodeId]);
        return;
      }
      await this.indexNode(session, event.workspaceId, node, { seq });
    } catch (error) {
      // The workspace or the file is gone: nothing to index.
      if (isGone(error) || isGoneRow(error)) return;
      throw error;
    }
  }

  /**
   * Indexes one live file. When its version is indexed already as the same kind, only a new name,
   * path or folder is written (a task file's title can come from its name, so it is read again).
   * `listedAt`: the file is from a backfill's list of the workspace, made at this change.
   */
  async indexNode(
    session: StorageSession,
    workspaceId: string,
    given: StorageNode,
    options: { force?: boolean; seq?: number | null; listedAt?: number } = {},
  ): Promise<void> {
    const known = await this.index.known(given.id);
    let node: StorageNode | null = given;
    if (options.listedAt !== undefined) {
      // The list gets old while the backfill works through it. What a change event wrote since is
      // right, and a file without rows may have left since.
      if (known?.eventSeq && known.eventSeq > options.listedAt) return;
      if (!known) node = await session.node(given.id);
      if (!node) return;
    }
    const kind = isTaskPath(node.path) ? 'task' : 'file';
    // Rows from before grep's columns (contracts/search.md, "grep_files and the index") are read again.
    const current =
      known && known.kind === kind && known.version !== null && known.grepState !== null && node.version != null && known.version >= node.version;
    if (current && !options.force) {
      const moved = known.path !== node.path || known.rootId !== node.rootId;
      // A backfill keeps every file it found. An event says that this one is there: whatever takes out
      // files it didn't find (`removeLeft`, `removeFilesNotIn`) then leaves it. When that came first,
      // the file has no rows left, and is read again.
      if (!moved && (options.seq === undefined || (await this.index.seen(node.id, options.seq)))) return;
      if (moved && kind === 'file' && (await this.index.repath({ nodeId: node.id, rootId: node.rootId, path: node.path, title: node.name, eventSeq: options.seq }))) return;
    }
    const { text, version, grep } = await this.readText(session, node);
    const file = indexedFile(node.path, text);
    await this.index.write({
      workspaceId,
      kind: file.kind,
      sourceId: node.id,
      nodeId: node.id,
      rootId: node.rootId,
      taskId: file.taskId,
      title: file.title,
      path: node.path,
      body: file.body,
      version,
      eventSeq: options.seq ?? null,
      updatedAt: node.updatedAt,
      grep: grepColumns(grep, file.body),
    });
  }

  /**
   * A file's text and the version it is: null text for a binary, large or unreadable file. And
   * what grep reads of it (null: nothing).
   */
  private async readText(session: StorageSession, node: StorageNode): Promise<{ text: string | null; version: number | null; grep: GrepRead | null }> {
    const version = node.version ?? null;
    if (indexedDocumentFormat(node)) return this.documentText(session, node);
    if (!readsContent(node)) return { text: null, version, grep: null };
    try {
      const content = await session.readContent(node.id, undefined, { maxBytes: MAX_CONTENT_BYTES });
      return { text: decodeText(content.bytes), version: content.version ?? version, grep: grepReadOf(content.bytes) };
    } catch (error) {
      if (error instanceof FileTooLargeError) return { text: null, version, grep: null };
      throw error;
    }
  }

  /**
   * A PDF's or an Office file's text (contracts/documents.md, "Search"), read by a document worker
   * after the tools' calls. One that can't be read is found by its name and path only: the
   * failure is logged, not retried.
   */
  private async documentText(session: StorageSession, node: StorageNode): Promise<{ text: string | null; version: number | null; grep: GrepRead | null }> {
    const format = indexedDocumentFormat(node)!;
    let content;
    try {
      content = await session.readContent(node.id, undefined, { maxBytes: DOCUMENT_LIMITS.fileBytes });
    } catch (error) {
      if (error instanceof FileTooLargeError) return { text: null, version: node.version ?? null, grep: null };
      throw error;
    }
    const version = content.version ?? node.version ?? null;
    const grep = grepReadFor(node, content.bytes);
    try {
      const { text } = await this.documents.read({ format, bytes: content.bytes, name: node.name, mode: 'index' }, 'index');
      return { text, version, grep };
    } catch (error) {
      this.logger.log(`Search: ${node.path} is indexed by its name only: ${error instanceof Error ? error.message : String(error)}`);
      return { text: null, version, grep };
    }
  }

  /**
   * Brings a renamed, moved or restored folder's files in line: each is indexed as it is now,
   * with a token for its share root alone. Returns their ids.
   */
  async reconcile(workspaceId: string, rootId: string, folderId: string, seq: number | null = null): Promise<string[]> {
    // A private root (a chat's files) is never searched (contracts/access-token.md, "Private roots").
    if (isPrivateRootId(rootId)) return [];
    const session = await this.storage.forIndex(workspaceId, rootId);
    const { nodes } = await session.list({ under: folderId });
    const files = nodes.filter((node) => node.kind === 'file');
    await inBatches(files, READ_CONCURRENCY, async (node) => {
      try {
        await this.indexNode(session, workspaceId, node, { seq });
      } catch (error) {
        if (isGone(error)) await this.index.removeNodes([node.id]);
        else throw error;
      }
    });
    return files.map((node) => node.id);
  }

  /**
   * A folder that moved out of a team folder into another share root took its files along. They can't
   * always be listed where they went: not in a private root, nor where the folder has gone on from
   * since. So what the team folder holds no more goes: nobody who opens the team folder finds them by
   * a name or a word.
   */
  private async forgetLeft(workspaceId: string, fromRootId: string | null | undefined, seq: number | null): Promise<void> {
    if (!isUuid(fromRootId) || isPrivateRootId(fromRootId)) return;
    const session = await this.storage.forIndex(workspaceId, fromRootId);
    const since = await this.index.now();
    const { nodes } = await session.list({ under: fromRootId });
    await this.index.removeLeft(
      workspaceId,
      fromRootId,
      nodes.filter((node) => node.kind === 'file').map((node) => node.id),
      seq,
      since,
    );
  }

  /**
   * A folder's delete, checked against storage now: when a folder is at that path again (it came
   * back, or another took its place first) its files stay, and only the other rows under the
   * path go.
   */
  async folderDeleted(workspaceId: string, rootId: string, folderPath: string, seq: number | null = null): Promise<void> {
    if (isPrivateRootId(rootId)) return;
    const session = await this.storage.forIndex(workspaceId, rootId);
    const live = await session.resolve(folderPath).catch((error: unknown) => {
      if (isGone(error)) return null;
      throw error;
    });
    const keep = live?.kind === 'folder' && live.rootId === rootId ? await this.reconcile(workspaceId, rootId, live.id, seq) : [];
    await this.index.removeUnder(workspaceId, rootId, folderPath, seq, keep);
  }

  /**
   * Indexes every live file of a workspace (skipping versions already indexed, unless `force`),
   * then forgets files no longer in the tree that nothing wrote since `startedAt`. A file that
   * can't be read is logged and keeps its rows, which grep then reads (`check`). `cursor` is the
   * tree's: the index holds every change up to it once the backfill is done.
   */
  async backfill(
    workspaceId: string,
    options: { force: boolean; startedAt: Date; rereadDocuments?: boolean },
  ): Promise<{ files: number; failed: number; removed: number; cursor: number }> {
    const session = await this.storage.forIndex(workspaceId);
    const { nodes, cursor } = await session.tree();
    await this.index.grepFloor(workspaceId, Number(cursor), 'start');
    const files = nodes.filter((node) => node.kind === 'file');
    let failed = 0;
    await inBatches(files, READ_CONCURRENCY, async (node) => {
      try {
        // An index older than documents' text (format 2) has their versions by name only: read them again.
        const force = options.force || (options.rereadDocuments === true && indexedDocumentFormat(node) !== null);
        await this.indexNode(session, workspaceId, node, { force, listedAt: Number(cursor) });
      } catch (error) {
        if (isGone(error)) return;
        failed++;
        this.logger.warn(`Search backfill of ${workspaceId}: ${node.path} was not indexed: ${error instanceof Error ? error.message : String(error)}`);
        await this.index.markCheck({ workspaceId, nodeId: node.id, rootId: node.rootId, path: node.path, updatedAt: node.updatedAt });
      }
    });
    const removed = await this.index.removeFilesNotIn(
      workspaceId,
      files.map((node) => node.id),
      options.startedAt,
    );
    return { files: files.length, failed, removed, cursor: Number(cursor) };
  }

  /** A file event given up on after its failures: grep reads that file until it is indexed again. */
  async giveUp(event: ChangeEventRef): Promise<void> {
    if (event.nodeKind !== 'file' || event.kind === 'delete' || !isUuid(event.workspaceId) || typeof event.path !== 'string') return;
    await this.index.markCheck({ workspaceId: event.workspaceId, nodeId: event.nodeId, rootId: event.rootId, path: event.path });
  }
}
