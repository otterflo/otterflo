import { isUuid } from '../../common/lib/ids.js';

/** contracts/change-events.md */
export const CHANGES_STREAM = 'otterflo:changes';
export const CHANGES_GROUP = 'api';

export interface ChangeEvent {
  seq: number;
  workspaceId: string;
  [field: string]: unknown;
}

/** A stream entry as ioredis returns it: [id, [field, value, field, value, …]]. */
export type StreamEntry = [id: string, fields: string[]];

/** The event in a stream entry (`XADD … * event <json>`), or null when it isn't a change event. */
export function parseChangeEntry(fields: string[]): ChangeEvent | null {
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] !== 'event') continue;
    try {
      const event = JSON.parse(fields[i + 1]!) as Partial<ChangeEvent>;
      if (Number.isSafeInteger(event.seq) && (event.seq as number) > 0 && isUuid(event.workspaceId)) {
        return event as ChangeEvent;
      }
    } catch {
      // Not JSON.
    }
    return null;
  }
  return null;
}
