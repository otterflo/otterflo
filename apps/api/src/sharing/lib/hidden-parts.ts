// Hidden parts of a shared chat (contracts/chat-sharing.md): what each reader sees of a chat's
// messages, of its runs and of their events, worked out every time they read from the share
// roots each part used and what the reader can open now. Framework-free.
import type { MessageAttachment } from '../../chats/entities/chat-message.entity.js';
import type { RunDto } from '../../runs/dto/runs.dto.js';
import type { StoredRunEvent } from '../../runs/lib/run-events.js';
import { teamFolderOf } from './step-places.js';

/** A team and its folder (share root). */
export interface TeamRoot {
  id: string;
  name: string;
  key: string;
  rootId: string;
}

/** What a person can open: every share root (owners and admins), or these. */
export interface RootAccess {
  all: boolean;
  roots: ReadonlySet<string>;
}

/** The folder name shown for a share root no team has any more. */
export const GONE_FOLDER = 'a deleted folder';

/** One reader's view of a workspace's folders, as their access is now. */
export interface Reader {
  canOpen(rootId: string): boolean;
  /** The folder's name, for "Hidden: used Finance". */
  nameOf(rootId: string): string;
  /** The share roots a workspace path's team folder could be (one, unless names collide); none when no team folder has its name. */
  rootsOfPath(path: string): string[];
}

/** Folder names are unique in a workspace regardless of case, as the storage service compares them. */
export const folderKey = (name: string) => name.normalize('NFC').toLowerCase();

export function readerFor(teams: readonly TeamRoot[], access: RootAccess): Reader {
  const names = new Map(teams.map((team) => [team.rootId, team.name]));
  return {
    canOpen: (rootId) => access.all || access.roots.has(rootId),
    nameOf: (rootId) => names.get(rootId) ?? GONE_FOLDER,
    rootsOfPath: (path) => {
      const folder = teamFolderOf(path);
      return folder ? teams.filter((team) => folderKey(team.name) === folderKey(folder)).map((team) => team.rootId) : [];
    },
  };
}

/** The roots of `roots` the reader can't open, each once, in order. */
export function hiddenRoots(roots: Iterable<string>, reader: Reader): string[] {
  const hidden: string[] = [];
  for (const root of roots) if (!reader.canOpen(root) && !hidden.includes(root)) hidden.push(root);
  return hidden;
}

/** The folder names of `roots`, each once. */
export function folderNames(roots: readonly string[], reader: Reader): string[] {
  return [...new Set(roots.map((root) => reader.nameOf(root)))];
}

/** Whether the reader can open the team folder a path is in. A path in no known folder is hidden. */
export function canOpenPath(path: string, reader: Reader): boolean {
  const roots = reader.rootsOfPath(path);
  return roots.length > 0 && roots.every((root) => reader.canOpen(root));
}

/** An attachment as a reader sees it: `{ nodeId }`, or hidden with its folder's name. */
export type AttachmentView = { nodeId: string } | { hidden: true; name: string | null };

/**
 * An attachment is hidden from a reader who can't open its folder. One attached before chats
 * could be shared has no folder on record: only its author sees it.
 */
export function attachmentFor(attachment: MessageAttachment, reader: Reader, readerIsAuthor: boolean): AttachmentView {
  if (attachment.rootId) {
    return reader.canOpen(attachment.rootId) ? { nodeId: attachment.nodeId } : { hidden: true, name: reader.nameOf(attachment.rootId) };
  }
  return readerIsAuthor ? { nodeId: attachment.nodeId } : { hidden: true, name: null };
}

/**
 * The share roots an agent's message depends on: what its run had used before it. A message
 * stored before chats could be shared has none on record, so it counts as using every folder
 * its person (`personRoots`) can open.
 */
export function messageRoots(sourceRoots: readonly string[] | null, personRoots: readonly string[]): readonly string[] {
  return sourceRoots ?? personRoots;
}

/** The roots an event recorded (`roots`); an event stored before sharing has none: every folder its person can open. */
function recordedRoots(data: Record<string, unknown>, personRoots: readonly string[]): string[] {
  return Array.isArray(data.roots) ? data.roots.filter((root): root is string => typeof root === 'string') : [...personRoots];
}

/** The event's data without `roots`, which is the API's own and never goes to clients. */
export function withoutRoots(data: Record<string, unknown>): Record<string, unknown> {
  if (!('roots' in data)) return data;
  const { roots: _roots, ...rest } = data;
  return rest;
}

/**
 * A run as a reader of its chat sees it. Once the run used a folder they can't open, its summary
 * and error are hidden (the agent's words may carry what it read); changed files they can't open
 * are left out.
 */
export function runFor(run: RunDto, used: Iterable<string>, reader: Reader): RunDto {
  const hidden = hiddenRoots(used, reader).length > 0;
  return {
    ...run,
    summary: hidden ? null : run.summary,
    error: hidden ? null : run.error,
    changedFiles: run.changedFiles.filter((path) => canOpenPath(path, reader)),
    conflicts: run.conflicts.filter((path) => canOpenPath(path, reader)),
  };
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

/**
 * A chat run's events as one reader sees them, fed in order (contracts/chat-sharing.md, "Hidden
 * parts"). It remembers the folders the run used so far:
 * - a step that used a folder the reader can't open arrives as `{ stepId, hidden, source }`;
 * - once the run used such a folder, the agent's text (`message.*`), its approval cards and the
 *   run's summary and error arrive hidden, with the folders' names in `sources`;
 * - changed files the reader can't open are left out.
 * `roots` (recorded by the API) never reaches a client.
 */
export class RunEventsView {
  private readonly used: string[] = [];
  private readonly steps = new Map<string, string[]>();

  constructor(
    private reader: Reader,
    /** What the run's person can open now, for events stored before chats could be shared. */
    private readonly personRoots: readonly string[],
  ) {}

  /** The reader's access as it is now. What the run used is kept. */
  setReader(reader: Reader): void {
    this.reader = reader;
  }

  /** Every share root the run used in the events seen so far. */
  usedRoots(): readonly string[] {
    return this.used;
  }

  private use(roots: readonly string[]): void {
    for (const root of roots) if (!this.used.includes(root)) this.used.push(root);
  }

  /** Hidden parts so far: the names of the folders the reader can't open, or null when there are none. */
  private sources(): string[] | null {
    const hidden = hiddenRoots(this.used, this.reader);
    return hidden.length ? folderNames(hidden, this.reader) : null;
  }

  view(event: StoredRunEvent): StoredRunEvent {
    const data = event.data;
    switch (event.type) {
      case 'step.started': {
        const stepId = typeof data.stepId === 'string' ? data.stepId : '';
        // A step started again (a resumed call) keeps what it used before too.
        const roots = [...new Set([...(this.steps.get(stepId) ?? []), ...recordedRoots(data, this.personRoots)])];
        this.use(roots);
        this.steps.set(stepId, roots);
        const hidden = hiddenRoots(roots, this.reader);
        if (hidden.length) return { ...event, data: { stepId, hidden: true, source: this.reader.nameOf(hidden[0]!) } };
        return { ...event, data: withoutRoots(data) };
      }
      case 'step.finished': {
        const stepId = typeof data.stepId === 'string' ? data.stepId : '';
        const hidden = hiddenRoots(this.steps.get(stepId) ?? [], this.reader);
        if (hidden.length) return { ...event, data: { stepId, status: data.status, hidden: true, source: this.reader.nameOf(hidden[0]!) } };
        return event;
      }
      case 'approval.requested': {
        this.use(recordedRoots(data, this.personRoots));
        const sources = this.sources();
        const approval = (data.approval && typeof data.approval === 'object' ? data.approval : {}) as Record<string, unknown>;
        if (!sources) return { ...event, data: withoutRoots(data) };
        // What the card asks (its tool, title, details and input) stays hidden; whom it waits for and its state don't.
        const { tool: _tool, title: _title, details: _details, input: _input, ...shown } = approval;
        return { ...event, data: { approval: { ...shown, hidden: true, sources } } };
      }
      case 'message.delta': {
        const sources = this.sources();
        return sources ? { ...event, data: { hidden: true, sources } } : event;
      }
      case 'message.completed': {
        const sources = this.sources();
        return sources ? { ...event, data: { messageId: data.messageId ?? null, hidden: true, sources } } : event;
      }
      case 'run.started': {
        const run = data.run && typeof data.run === 'object' ? (data.run as RunDto) : null;
        return run ? { ...event, data: { ...data, run: runFor(run, this.used, this.reader) } } : event;
      }
      case 'run.finished':
      case 'run.failed': {
        const sources = this.sources();
        const shown: Record<string, unknown> = { ...data };
        if ('changedFiles' in data) shown.changedFiles = strings(data.changedFiles).filter((path) => canOpenPath(path, this.reader));
        if ('conflicts' in data) shown.conflicts = strings(data.conflicts).filter((path) => canOpenPath(path, this.reader));
        if (sources) {
          if ('summary' in data) shown.summary = null;
          if ('error' in data) shown.error = null;
          shown.hidden = true;
          shown.sources = sources;
        }
        return { ...event, data: shown };
      }
      default:
        return event;
    }
  }
}
