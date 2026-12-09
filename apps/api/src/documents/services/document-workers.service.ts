import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Worker } from 'node:worker_threads';
import type { ConvertJob, Converted } from '../lib/convert.js';
import { DocumentError, LIMITS, type ReadFormat } from '../lib/formats.js';
import type { ReadAnswer, ReadMode, ReadOptions } from '../lib/read-types.js';
import type { UploadedFile } from '../../skills/lib/skill-upload.js';
import type { WorkerAnswer, WorkerJob, WorkerResult } from '../lib/worker-jobs.js';

/** Who is waiting: a tool call (an agent waits for it) goes before search indexing. */
export type WorkerPriority = 'tool' | 'index';

export interface WorkerLimits {
  timeoutMs: number;
  heapMb: number;
  workers: number;
  queueWaitMs: number;
}

/** How long a worker may take to load its code before its job starts. */
const LOAD_MS = 30_000;
/** How long a worker that answered may take to end by itself. */
const LINGER_MS = 5_000;

const DEFAULTS: WorkerLimits = { timeoutMs: LIMITS.workerMs, heapMb: LIMITS.workerHeapMb, workers: LIMITS.workers, queueWaitMs: LIMITS.queueWaitMs };

/**
 * The worker's file. Built, it is `worker.js` in ../lib; under the tests (vitest runs the
 * TypeScript sources) it is `worker.ts`, run with Node's type stripping and a hook that finds
 * sources for `.js` imports (lib/ts-worker-hooks.mjs).
 */
function workerEntry(): { url: URL; execArgv: string[] } {
  const here = import.meta.url;
  if (here.endsWith('.ts')) return { url: new URL('../lib/worker.ts', here), execArgv: ['--import', new URL('../lib/ts-worker-hooks.mjs', here).href] };
  return { url: new URL('../lib/worker.js', here), execArgv: [] };
}

interface Waiting {
  start: () => void;
  fail: (error: Error) => void;
  timer: NodeJS.Timeout | null;
}

/**
 * Parses documents and makes them in worker threads (contracts/documents.md, "Limits"): one
 * thread per file, with a heap limit, no environment variables and a deadline after which it is
 * stopped. At most `workers` run at once; tool calls wait before indexing does, and a tool call
 * that waits too long is told the server is busy.
 */
@Injectable()
export class DocumentWorkers implements OnModuleDestroy {
  private readonly logger = new Logger(DocumentWorkers.name);
  private limits: WorkerLimits = DEFAULTS;
  private running = 0;
  private readonly queues: Record<WorkerPriority, Waiting[]> = { tool: [], index: [] };
  private readonly threads = new Set<Worker>();
  private closed = false;

  /** Other limits, for tests. */
  withLimits(limits: Partial<WorkerLimits>): this {
    this.limits = { ...DEFAULTS, ...limits };
    return this;
  }

  /** read_document's answer, or search's text (`mode: 'index'`). */
  read(input: { format: ReadFormat; bytes: Uint8Array; name: string; options?: ReadOptions; mode?: ReadMode }, priority: WorkerPriority = 'tool'): Promise<ReadAnswer> {
    // The bytes move to the worker: a view on a shared buffer (a pooled Buffer) is copied first.
    const owned = input.bytes.byteOffset === 0 && input.bytes.byteLength === input.bytes.buffer.byteLength ? input.bytes : new Uint8Array(input.bytes);
    return this.run(
      { op: 'read', format: input.format, bytes: owned, name: input.name, options: input.options ?? {}, mode: input.mode ?? 'read' },
      priority,
    ) as Promise<ReadAnswer>;
  }

  convert(job: ConvertJob): Promise<Converted> {
    return this.run({ op: 'convert', ...job }, 'tool') as Promise<Converted>;
  }

  /** A `.zip` of skills unpacked in a worker's thread (contracts/skills.md, "Imports"); a refusal is a DocumentError. */
  unpackSkills(bytes: Uint8Array): Promise<{ files: UploadedFile[] }> {
    const owned = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : new Uint8Array(bytes);
    return this.run({ op: 'unpack_skills', bytes: owned }, 'tool') as Promise<{ files: UploadedFile[] }>;
  }

  /** Runs one job in a thread of its own, once a slot is free. */
  async run(job: WorkerJob, priority: WorkerPriority): Promise<WorkerResult> {
    await this.slot(priority);
    try {
      return await this.thread(job);
    } finally {
      this.release();
    }
  }

  onModuleDestroy(): void {
    this.closed = true;
    for (const queue of Object.values(this.queues)) for (const waiting of queue.splice(0)) waiting.fail(new DocumentError('The server is shutting down.'));
    for (const thread of this.threads) void thread.terminate();
  }

  private slot(priority: WorkerPriority): Promise<void> {
    if (this.closed) return Promise.reject(new DocumentError('The server is shutting down.'));
    if (this.running < this.limits.workers) {
      this.running++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const waiting: Waiting = { start: resolve, fail: reject, timer: null };
      if (priority === 'tool') {
        waiting.timer = setTimeout(() => {
          const queue = this.queues.tool;
          const at = queue.indexOf(waiting);
          if (at >= 0) queue.splice(at, 1);
          reject(new DocumentError('Documents are busy on this server right now. Try again in a moment.'));
        }, this.limits.queueWaitMs);
      }
      this.queues[priority].push(waiting);
    });
  }

  private release(): void {
    const next = this.queues.tool.shift() ?? this.queues.index.shift();
    if (!next) {
      this.running--;
      return;
    }
    if (next.timer) clearTimeout(next.timer);
    // The slot passes straight on.
    next.start();
  }

  private thread(job: WorkerJob): Promise<WorkerResult> {
    const { url, execArgv } = workerEntry();
    const transfer = job.op === 'read' ? [job.bytes.buffer as ArrayBuffer] : [];
    return new Promise<WorkerResult>((resolve, reject) => {
      let settled = false;
      const worker = new Worker(url, {
        workerData: job,
        transferList: transfer,
        execArgv,
        // No service token, no database address: nothing of the API's environment.
        env: {},
        stdout: false,
        stderr: false,
        resourceLimits: { maxOldGenerationSizeMb: this.limits.heapMb, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
      });
      this.threads.add(worker);
      const finish = (error: Error | null, result?: WorkerResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(loading);
        if (timer) clearTimeout(timer);
        if (error) {
          this.threads.delete(worker);
          void worker.terminate().catch(() => undefined);
        } else {
          // A worker that answered ends by itself; stopping it while it unloads can crash the
          // process, so it is only stopped when it lingers.
          const linger = setTimeout(() => void worker.terminate().catch(() => undefined), LINGER_MS);
          linger.unref();
          worker.once('exit', () => {
            clearTimeout(linger);
            this.threads.delete(worker);
          });
        }
        if (error) reject(error);
        else resolve(result!);
      };
      // The job's deadline starts when its code has loaded; loading has a deadline of its own.
      let timer: NodeJS.Timeout | null = null;
      const loading = setTimeout(() => finish(new DocumentError('The document worker didn\'t start. Try again.')), LOAD_MS);
      worker.on('message', (answer: WorkerAnswer) => {
        if ('started' in answer) {
          clearTimeout(loading);
          timer = setTimeout(() => {
            const seconds = Math.max(1, Math.round(this.limits.timeoutMs / 1000));
            finish(new DocumentError(`Reading or making this document took longer than ${seconds} second${seconds === 1 ? '' : 's'}, so it was stopped.`));
          }, this.limits.timeoutMs);
          return;
        }
        if (answer.ok) finish(null, answer.result);
        else if (answer.known) finish(new DocumentError(answer.message));
        else {
          this.logger.warn(`A document worker failed: ${answer.message}`);
          finish(new DocumentError("This document can't be read: it may be damaged, or in a form that isn't supported."));
        }
      });
      worker.once('error', (error: Error & { code?: string }) => {
        if (error.code === 'ERR_WORKER_OUT_OF_MEMORY') {
          finish(new DocumentError(`Reading or making this document took more than ${this.limits.heapMb} MiB of memory, so it was stopped.`));
          return;
        }
        this.logger.warn(`A document worker stopped: ${error.message}`);
        finish(new DocumentError("This document can't be read: it may be damaged, or in a form that isn't supported."));
      });
      worker.once('exit', (code) => {
        if (!settled) finish(new DocumentError(`The document worker ended without an answer (exit code ${code}).`));
      });
    });
  }
}
