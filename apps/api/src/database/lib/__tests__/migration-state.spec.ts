import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { knownMigrations, migrationTimestamp, pendingMigrations } from '../migration-state.js';

describe("this build's migrations", () => {
  it('are the files named <13 digits>-<Name>.ts or .js, not maps or declarations', () => {
    expect(migrationTimestamp('1795913900300-SessionMachineGone.ts')).toBe('1795913900300');
    expect(migrationTimestamp('1795913900300-SessionMachineGone.js')).toBe('1795913900300');
    expect(migrationTimestamp('1795913900300-SessionMachineGone.js.map')).toBeNull();
    expect(migrationTimestamp('1795913900300-SessionMachineGone.d.ts')).toBeNull();
    expect(migrationTimestamp('README.md')).toBeNull();
  });

  it('include the real folder, the sign-up allowlist among them', async () => {
    const known = await knownMigrations();
    expect(known.length).toBeGreaterThan(50);
    expect(known).toContain('1795972363528');
    expect([...known].sort()).toEqual(known);
  });

  it("are pending when the database hasn't run them; newer ones it has don't count", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'otterflo-migrations-'));
    for (const file of ['1795000000001-One.js', '1795000000001-One.js.map', '1795000000002-Two.js', '1795000000003-Three.js']) writeFileSync(join(dir, file), '');
    const query = (rows: Array<{ timestamp: string | number }>) => async () => rows;
    expect(await pendingMigrations(query([{ timestamp: '1795000000001' }]), dir)).toEqual(['1795000000002', '1795000000003']);
    expect(await pendingMigrations(query([{ timestamp: 1795000000001 }, { timestamp: '1795000000002' }, { timestamp: '1795000000003' }, { timestamp: '1795000000009' }]), dir)).toEqual([]);
  });
});
