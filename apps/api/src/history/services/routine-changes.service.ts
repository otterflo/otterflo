import { Injectable } from '@nestjs/common';
import { RoutineVersionsService } from '../../routines/services/routine-versions.service.js';
import type { HistoryRoutineChangeDto } from '../dto/history.dto.js';
import type { TimeMark } from '../lib/cursor.js';
import { nothing, type Source } from '../lib/page.js';
import type { HistoryWho } from '../lib/told.js';

/** Changes read besides those a page can take: the ones of the mark's own millisecond come first again. */
const SPARE = 10;

export interface RoutineChangesQuestion {
  workspaceId: string;
  readerId: string;
  /** Only changes made while the routine was in this team folder. */
  teamId: string | null;
  who: HistoryWho;
  /** Read the changes before this one. Null: none are left. */
  from: TimeMark | null;
  limit: number;
}

/** Changes to routines, for History (contracts/product-api.md, "History"). */
@Injectable()
export class RoutineChangesService {
  constructor(private readonly versions: RoutineVersionsService) {}

  /**
   * The newest changes before `from` the reader may read of: those of routines they can see now, made
   * while the routine was in a folder they can open.
   */
  async find({ workspaceId, readerId, teamId, who, from, limit }: RoutineChangesQuestion): Promise<Source<HistoryRoutineChangeDto, TimeMark>> {
    if (!from) return nothing();
    const time = Date.parse(from.at);
    // Many can have one time: all of a person's routines are paused at once when they leave. So it asks for more until it is past the mark.
    for (let asked = limit + SPARE; ; asked *= 4) {
      const rows = await this.versions.inWorkspace(workspaceId, readerId, {
        before: new Date(time + 1),
        teamId: teamId ?? undefined,
        who: who === 'everyone' ? undefined : who,
        limit: asked,
      });
      const ended = rows.length < asked;
      const mark = rows.findIndex((row) => row.id === from.id);
      if (!ended && mark < 0 && rows.at(-1)!.at.getTime() === time) continue;
      const found = rows.slice(mark + 1).map((row) => ({ at: row.at.getTime(), mark: { at: row.at.toISOString(), id: row.id }, item: { ...row, at: row.at.toISOString() } }));
      if (ended) return { from, found, stopped: null };
      if (found.length >= limit) return { from, found, stopped: { at: found.at(-1)!.at, mark: found.at(-1)!.mark } };
    }
  }
}
