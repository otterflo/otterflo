import { Injectable, Logger } from '@nestjs/common';
import type { LoadedMemories, MemorySource, PersonMemoryScope, RunMemoryScope } from '../lib/memory-section.js';

/**
 * What Otterflo remembers in the generated files (contracts/memory.md, "Run start"), through
 * whatever the memory module provides: it calls `use` with its source when it starts, as the
 * instructions module fills InstructionLayers, so this module never imports it. Until then, and
 * while memory is off, there is nothing. A source that fails gives nothing: the files are built
 * without memories, never without the rest.
 */
@Injectable()
export class MemoryLayers {
  private readonly logger = new Logger(MemoryLayers.name);
  private source: MemorySource | null = null;

  use(source: MemorySource): void {
    this.source = source;
  }

  async forRun(scope: RunMemoryScope): Promise<LoadedMemories | null> {
    if (!this.source) return null;
    try {
      return await this.source.forRun(scope);
    } catch (error) {
      this.logger.warn(`Run ${scope.run.id}: its memories weren't loaded: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  async forPerson(scope: PersonMemoryScope): Promise<LoadedMemories | null> {
    if (!this.source) return null;
    try {
      return await this.source.forPerson(scope);
    } catch (error) {
      this.logger.warn(`Memories for ${scope.userId} weren't loaded: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
}
