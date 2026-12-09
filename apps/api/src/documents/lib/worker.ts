// A document worker: one thread per file or conversion, started by DocumentWorkers
// (services/document-workers.service.ts) with a heap limit, no environment and a deadline. It
// does one job from `workerData`, posts the answer and ends. Framework-free.
import { parentPort, workerData } from 'node:worker_threads';
import { convertDocument } from './convert.js';
import { extractDocument } from './extract.js';
import { DocumentError } from './formats.js';
import { UploadRefused, unpackZip } from '../../skills/lib/skill-upload.js';
import type { WorkerAnswer, WorkerJob, WorkerResult } from './worker-jobs.js';

async function work(job: WorkerJob): Promise<WorkerResult> {
  switch (job.op) {
    case 'read':
      return extractDocument(job.format, job.bytes, job.name, job.options, job.mode);
    case 'convert':
      return convertDocument(job);
    case 'unpack_skills':
      try {
        return { files: unpackZip(job.bytes) };
      } catch (error) {
        // The upload's own words: a known refusal, said to the person as it is.
        throw error instanceof UploadRefused ? new DocumentError(error.message) : error;
      }
    case 'spin':
      for (;;) {
        // Never ends: the deadline stops the thread.
      }
    case 'hog': {
      const held: string[][] = [];
      for (;;) held.push(Array.from({ length: 100_000 }, (_, i) => `${i}`.repeat(10)));
    }
  }
}

const job = workerData as WorkerJob;
// The deadline counts from here, not from the thread's start.
parentPort!.postMessage({ started: true } satisfies WorkerAnswer);
work(job).then(
  (result) => {
    const transfer = 'bytes' in result && result.bytes instanceof Uint8Array ? [result.bytes.buffer as ArrayBuffer] : [];
    parentPort!.postMessage({ ok: true, result } satisfies WorkerAnswer, transfer);
  },
  (error: unknown) => {
    const known = error instanceof DocumentError;
    const message = error instanceof Error ? error.message : String(error);
    parentPort!.postMessage({ ok: false, message, known } satisfies WorkerAnswer);
  },
);
