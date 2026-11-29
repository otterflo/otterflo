import { Injectable } from '@nestjs/common';
import { type InstructionScope, type InstructionSet, type InstructionSource, NO_INSTRUCTIONS } from '../lib/instructions.js';

/**
 * The instruction layers a generated AGENTS.md reads (contracts/agents-anywhere.md,
 * "Instructions"), through whatever the instructions module provides: it calls `use` with its
 * source when it starts, as modules add parts to a run's context. Until then there are none.
 * A source that fails throws: a person's files aren't rebuilt without their instructions, and a
 * run's are built without them (AgentFilesService).
 */
@Injectable()
export class InstructionLayers {
  private source: InstructionSource | null = null;

  use(source: InstructionSource): void {
    this.source = source;
  }

  for(scope: InstructionScope): Promise<InstructionSet> {
    return this.source ? this.source.read(scope) : Promise.resolve(NO_INSTRUCTIONS);
  }
}
