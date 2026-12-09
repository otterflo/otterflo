import { Injectable, Logger } from '@nestjs/common';
import type { Run } from '../entities/run.entity.js';

/** A step as it starts, with the runner's `input` (never stored). */
export interface StartedStep {
  stepId: string;
  tool: { name: string; server: string };
}

/** What another module adds to a step's stored data as it starts (the skill a "Used the … skill" step used), or null. */
export type StepHook = (run: Run, step: StartedStep, input: unknown) => Promise<Record<string, unknown> | null>;

/**
 * Lets modules that depend on RunsModule hear a step as it starts, with its input, and add to its
 * stored data: the skills module records a skill's use and names the skill (contracts/skills.md,
 * '"Used skill" steps'). A hook that fails adds nothing: it never holds a run's events up.
 */
@Injectable()
export class RunStepHooks {
  private readonly logger = new Logger(RunStepHooks.name);
  private readonly hooks: StepHook[] = [];

  add(hook: StepHook): void {
    this.hooks.push(hook);
  }

  async started(run: Run, step: StartedStep, input: unknown): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const hook of this.hooks) {
      try {
        Object.assign(out, (await hook(run, step, input)) ?? {});
      } catch (error) {
        this.logger.warn(`A step hook for run ${run.id} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return out;
  }
}
