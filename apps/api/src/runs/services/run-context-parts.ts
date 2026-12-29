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
  /**
   * The built-in agent's guide: "Your access" and the instruction sections of the same AGENTS.md
   * (the workspace's, the run's teams', its person's own), then its memories and skills, as
   * Markdown, or null when there are none (contracts/builtin-agent.md, "Run file"). The runner puts
   * it in the built-in agent's run file.
   */
  guide: string | null;
  /**
   * The skills a coding agent finds in its own skills folder (contracts/skills.md, "In a sandbox"):
   * `[{ id, name, title, scope, where, path, files: [{ path, size, content }] }]`, content base64,
   * written read only by the runner. Empty for the built-in agent, which uses list_skills and
   * use_skill, and with the `skill` rule Off.
   */
  skills: unknown[] | null;
  /**
   * A lead's or a helper's part (contracts/agent-swarms.md, "Runner protocol"): `{ role, depth,
   * canStartHelpers, helper?, wake? }`, or null for a run that neither leads nor helps.
   */
  swarm: object | null;
  /** A lead's: what its pool has left for its own work. Left out: the run's own `budget`. */
  budget?: { maxCostCents: number; maxMinutes: number };
}

/** A `history` entry, as the run context carries it. */
export interface HistoryEntry {
  role: 'user' | 'assistant';
  content: string;
  name: string;
}

export const NO_EXTRAS: RunContextExtras = { repos: [], secrets: [], agentFiles: null, guide: null, skills: null, swarm: null };

type Part<K extends keyof RunContextExtras> = (run: Run, options: { remote: boolean }) => Promise<RunContextExtras[K] | undefined>;
type GroupPart = (run: Run, options: { remote: boolean }) => Promise<Partial<RunContextExtras> | undefined>;
type HistoryPart = (run: Run, base: HistoryEntry[], about: readonly string[]) => Promise<HistoryEntry[]>;

/**
 * Lets modules that depend on RunsModule add to the runner's context without RunsModule
 * depending on them: the GitHub module adds `repos`. Each part has a default (NO_EXTRAS) for
 * when its module isn't there.
 */
@Injectable()
export class RunContextParts {
  private readonly parts = new Map<keyof RunContextExtras, Part<keyof RunContextExtras>>();
  private readonly groups: GroupPart[] = [];
  private readonly noteParts: Array<(run: Run, options: { remote: boolean }) => Promise<string[]>> = [];
  private historyPart: HistoryPart | null = null;

  /**
   * What another module adds to a run's `history`, after the run's own (the chat's earlier
   * messages): a woken lead's earlier turns (contracts/agent-swarms.md, "Runner protocol").
   * `about`: the lines for what the run's own messages are about, which its instruction has.
   */
  setHistory(part: HistoryPart): void {
    this.historyPart = part;
  }

  async history(run: Run, base: HistoryEntry[], about: readonly string[]): Promise<HistoryEntry[]> {
    return this.historyPart ? this.historyPart(run, base, about) : base;
  }

  set<K extends keyof RunContextExtras>(key: K, part: Part<K>): void {
    this.parts.set(key, part as Part<keyof RunContextExtras>);
  }

  /**
   * Parts one pass makes together, so it runs once per context: the agent files module's
   * `agentFiles` and `guide`, from the same instruction layers.
   */
  setGroup(part: GroupPart): void {
    this.groups.push(part);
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
    for (const [key, part] of this.parts) {
      const value = await part(run, options);
      // A part with nothing to say leaves the run's own value (the woken lead's `history` and `budget`).
      if (value !== undefined) (extras as Record<keyof RunContextExtras, unknown>)[key] = value;
    }
    for (const group of this.groups) {
      const values = await group(run, options);
      for (const [key, value] of Object.entries(values ?? {})) if (value !== undefined) (extras as unknown as Record<string, unknown>)[key] = value;
    }
    return extras;
  }
}
