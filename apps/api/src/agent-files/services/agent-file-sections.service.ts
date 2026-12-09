import { Injectable } from '@nestjs/common';
import type { Run } from '../../runs/entities/run.entity.js';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';

/** What a section of a run's AGENTS.md (and the built-in agent's guide) is built from. */
export interface RunSectionInput {
  run: Run;
  workspaceName: string;
  personName: string;
  /** The teams whose instructions the run gets (`instructionTeams`), General first. */
  teams: ReadonlyArray<{ id: string; name: string }>;
  /** A chat already shared when the run started: nothing personal reaches it. */
  shared: boolean;
  /** A task run's folder. */
  taskFolder: { path: string; rootId: string } | null;
  /** The run's rules, with its mode applied. */
  rules: Record<string, ToolRuleValue>;
}

/** What a section of a person's own AGENTS.md (their folder or drive) is built from. */
export interface PersonSectionInput {
  workspaceId: string;
  workspaceName: string;
  userId: string;
  personName: string;
  /** The teams the person is in, General first. */
  teams: ReadonlyArray<{ id: string; name: string }>;
}

/**
 * One named section of the generated AGENTS.md that another module writes (skills' "Skills"):
 * its Markdown (with its `##` heading) for a run and for a person, and for a person what the
 * agent-files answer carries beside the files. Memory has its own seam (MemoryLayers).
 */
export interface SectionProducer {
  forRun(input: RunSectionInput): Promise<string | null>;
  forPerson(input: PersonSectionInput): Promise<{ section: string | null; answer?: Record<string, unknown> }>;
}

/** The sections, in AGENTS.md's order: after the instructions and the memories, before the map. */
export const SECTION_ORDER = ['skills'] as const;
export type SectionName = (typeof SECTION_ORDER)[number];

/**
 * The sections other modules add to the generated files (contracts/agents-anywhere.md,
 * "AGENTS.md"): each module sets its producer when it starts, as modules add parts to a run's
 * context. A section that fails is left out, and the files are built without it: it never fails
 * a run or a person's files.
 */
@Injectable()
export class AgentFileSections {
  private readonly producers = new Map<SectionName, SectionProducer>();

  set(name: SectionName, producer: SectionProducer): void {
    this.producers.set(name, producer);
  }

  async forRun(input: RunSectionInput, onError: (name: SectionName, error: unknown) => void): Promise<Partial<Record<SectionName, string | null>>> {
    const out: Partial<Record<SectionName, string | null>> = {};
    for (const name of SECTION_ORDER) {
      const producer = this.producers.get(name);
      if (!producer) continue;
      out[name] = await producer.forRun(input).catch((error: unknown) => {
        onError(name, error);
        return null;
      });
    }
    return out;
  }

  async forPerson(
    input: PersonSectionInput,
    onError: (name: SectionName, error: unknown) => void,
  ): Promise<{ sections: Partial<Record<SectionName, string | null>>; answer: Record<string, unknown> }> {
    const sections: Partial<Record<SectionName, string | null>> = {};
    const answer: Record<string, unknown> = {};
    for (const name of SECTION_ORDER) {
      const producer = this.producers.get(name);
      if (!producer) continue;
      const made: { section: string | null; answer?: Record<string, unknown> } = await producer.forPerson(input).catch((error: unknown) => {
        onError(name, error);
        return { section: null };
      });
      sections[name] = made.section;
      Object.assign(answer, made.answer ?? {});
    }
    return { sections, answer };
  }
}
