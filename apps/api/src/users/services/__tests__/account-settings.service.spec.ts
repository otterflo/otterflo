import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import type { UserSettings } from '../../entities/user-settings.entity.js';
import { AccountSettingsService } from '../account-settings.service.js';

const ALEX = 'a1b2c3d4-0000-4000-8000-000000000001';
const person = { userId: ALEX, name: 'Alex Morgan', email: 'alex@acme.example', apiKey: null } as Actor;
const key = { ...person, apiKey: { id: 'k1', name: 'Laptop', workspaceId: 'ws-1' } } as Actor;
const run = { ...person, run: { id: 'r1', agent: { id: 'otterflo', name: 'Otterflo' }, expiresAt: new Date() } } as Actor;

/** The service over one person's row, or none. */
function service(row: Partial<UserSettings> | null) {
  const settings = { findOneBy: vi.fn(async () => row), upsert: vi.fn(async () => undefined) };
  return { service: new AccountSettingsService(settings as never), settings };
}

describe('AccountSettingsService', () => {
  it('answers the defaults for someone who never chose anything, or not everything', async () => {
    const defaults = { suggestToColleagues: true, defaultEffort: null, view: 'simple' };
    expect(await service(null).service.get(person)).toEqual(defaults);
    expect(await service({ suggestToColleagues: true, defaultEffort: null, view: null }).service.get(person)).toEqual(defaults);
    expect(await service({ suggestToColleagues: false, defaultEffort: 'high', view: 'detailed' }).service.get(person)).toEqual({
      suggestToColleagues: false,
      defaultEffort: 'high',
      view: 'detailed',
    });
  });

  it('writes only the setting it was sent, so one never resets another', async () => {
    const { service: accounts, settings } = service(null);
    for (const change of [{ view: 'detailed' }, { view: null }, { suggestToColleagues: false }, { defaultEffort: 'low' }] as const) {
      settings.upsert.mockClear();
      await accounts.update(person, change);
      expect(settings.upsert.mock.calls).toEqual([[{ userId: ALEX, ...change }, ['userId']]]);
    }
    settings.upsert.mockClear();
    await accounts.update(person, {});
    expect(settings.upsert).not.toHaveBeenCalled();
  });

  it("answers a person's view, and always the default to an API key or a run", async () => {
    const { service: accounts, settings } = service({ view: 'detailed' });
    expect(await accounts.viewOf(person)).toBe('detailed');
    settings.findOneBy.mockClear();
    expect([await accounts.viewOf(key), await accounts.viewOf(run)]).toEqual(['simple', 'simple']);
    expect(settings.findOneBy).not.toHaveBeenCalled();
  });
});
