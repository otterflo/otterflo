import { describe, expect, it } from 'vitest';
import { parseTaskInclude } from '../task-include.js';

describe('include on the task list', () => {
  it('asks for nothing without a name', () => {
    for (const value of [undefined, '', ' ', ',', ' , ']) expect([...parseTaskInclude(value)]).toEqual([]);
  });

  it('takes the names it knows, once each, and refuses any other', () => {
    expect([...parseTaskInclude('designs')]).toEqual(['designs']);
    expect([...parseTaskInclude(' designs ,designs,')]).toEqual(['designs']);
    for (const value of ['design', 'Designs', 'designs,comments', 'constructor']) expect(() => parseTaskInclude(value)).toThrow('include takes "designs".');
  });
});
