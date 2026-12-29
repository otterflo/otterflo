import { getMetadataArgsStorage } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { Run } from '../../entities/run.entity.js';
import { rowToRun } from '../run-mapper.js';

describe('a run read with plain SQL', () => {
  it('has every column of the entity: what a run may do is worked out from it', () => {
    const columns = getMetadataArgsStorage()
      .columns.filter((column) => column.target === Run)
      .map((column) => column.propertyName);
    expect(columns).toContain('fixesCheck');
    expect(Object.keys(rowToRun({}))).toEqual(expect.arrayContaining(columns));
  });

  it('keeps the failed check it was started to fix', () => {
    const check = { mountId: 'm-1', repo: 'acme/api', branch: 'main', pullRequest: 1, headSha: 'abc', check: { name: 'test', conclusion: 'failure', url: null } };
    expect(rowToRun({ fixes_check: check }).fixesCheck).toEqual(check);
    expect(rowToRun({}).fixesCheck).toBeNull();
  });
});
