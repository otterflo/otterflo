import { Injectable } from '@nestjs/common';

/** A skill a run was given, as a step names it: its share root (null for the workspace's own) and its folder. */
export interface RunSkillPlace {
  rootId: string | null;
  path: string;
}

/** Finds what a run's skill steps work in: a skill by the name the run gave it, and the folders of every skill it got. */
export interface SkillPlaceSource {
  skillOf(runId: string, name: string): Promise<RunSkillPlace | null>;
  rootsOf(runId: string): Promise<string[]>;
}

/**
 * Where a run's skill steps work (contracts/skills.md, '"Used skill" steps'), through whatever the
 * skills module provides: it calls `use` with its source when it starts, as the instructions
 * module fills InstructionLayers. Until then a skill step stays unplaced (every folder).
 */
@Injectable()
export class SkillStepPlaces {
  private source: SkillPlaceSource | null = null;

  use(source: SkillPlaceSource): void {
    this.source = source;
  }

  skillOf(runId: string, name: string): Promise<RunSkillPlace | null> {
    return this.source ? this.source.skillOf(runId, name) : Promise.resolve(null);
  }

  rootsOf(runId: string): Promise<string[] | null> {
    return this.source ? this.source.rootsOf(runId) : Promise.resolve(null);
  }
}
