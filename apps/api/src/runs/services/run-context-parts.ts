import { Injectable } from '@nestjs/common';
import type { Run } from '../entities/run.entity.js';

/** Parts of a run's context that other modules add (contracts/agent-runs.md, "Runner protocol"). */
export interface RunContextExtras {
  /** The GitHub repos mounted in a task run's folder (contracts/github.md, "Runs"). */
  repos: unknown[];
  /** The secrets the run may get, by reference, never their values (contracts/secrets.md, "API to runner"). */
  secrets: unknown[];
  /** The generated AGENTS.md and CLAUDE.md for the run's person and reach (contracts/agents-anywhere.md, "In a run"), or null. */
  agentFiles: { files: Array<{ path: string; content: string }>; generation: number } | null;
}

export const NO_EXTRAS: RunContextExtras = { repos: [], secrets: [], agentFiles: null };

type Part<K extends keyof RunContextExtras> = (run: Run, options: { remote: boolean }) => Promise<RunContextExtras[K]>;

/**
 * Lets modules that depend on RunsModule add to the runner's context without RunsModule
 * depending on them: the GitHub module adds `repos`. Each part has a default (NO_EXTRAS) for
 * when its module isn't there.
 */
@Injectable()
export class RunContextParts {
  private readonly parts = new Map<keyof RunContextExtras, Part<keyof RunContextExtras>>();
  private readonly noteParts: Array<(run: Run, options: { remote: boolean }) => Promise<string[]>> = [];

  set<K extends keyof RunContextExtras>(key: K, part: Part<K>): void {
    this.parts.set(key, part as Part<keyof RunContextExtras>);
  }

  /**
   * Lines another module adds to the run's instruction, after Otterflo's own notes: the GitHub
   * module lists the repos a chat run didn't get (contracts/github.md, "Chats").
   */
  addNotes(part: (run: Run, options: { remote: boolean }) => Promise<string[]>): void {
    this.noteParts.push(part);
  }

  async notes(run: Run, options: { remote: boolean }): Promise<string[]> {
    const lines: string[] = [];
    for (const part of this.noteParts) lines.push(...(await part(run, options)));
    return lines;
  }

  async for(run: Run, options: { remote: boolean }): Promise<RunContextExtras> {
    const extras: RunContextExtras = { ...NO_EXTRAS };
    for (const [key, part] of this.parts) (extras as Record<keyof RunContextExtras, unknown>)[key] = await part(run, options);
    return extras;
  }
}
