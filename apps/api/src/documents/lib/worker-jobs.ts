// What the API hands a document worker and what it answers (document-workers.service.ts,
// worker.ts). Framework-free.
import type { ConvertJob, Converted } from './convert.js';
import type { ReadFormat } from './formats.js';
import type { ReadAnswer, ReadMode, ReadOptions } from './read-types.js';
import type { UploadedFile } from '../../skills/lib/skill-upload.js';

export type WorkerJob =
  | { op: 'read'; format: ReadFormat; bytes: Uint8Array; name: string; options: ReadOptions; mode: ReadMode }
  | ({ op: 'convert' } & ConvertJob)
  /** A `.zip` of skills from a person's computer (contracts/skills.md, "Imports"): unpacked here, never in the API's own thread. */
  | { op: 'unpack_skills'; bytes: Uint8Array }
  /** Tests only: work that never ends, or that takes all the memory it can. */
  | { op: 'spin' }
  | { op: 'hog' };

export type WorkerResult = ReadAnswer | Converted | { files: UploadedFile[] };

/** `started` comes first, once the worker's code is loaded, then one answer. */
export type WorkerAnswer = { started: true } | { ok: true; result: WorkerResult } | { ok: false; message: string; known: boolean };
