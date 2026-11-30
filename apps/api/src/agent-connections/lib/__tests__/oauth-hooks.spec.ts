import { describe, expect, it } from 'vitest';
import { isDenial } from '../oauth-hooks.js';

describe('the consent steps the newest-sign-in check skips', () => {
  it('lets Cancel through: /oauth2/consent with accept false', () => {
    expect(isDenial('/oauth2/consent', { accept: false, oauth_query: 'client_id=c&sig=s' })).toBe(true);
  });

  it('checks everything else: Allow, continue, and anything that only looks like a denial', () => {
    expect(isDenial('/oauth2/consent', { accept: true, oauth_query: 'client_id=c&sig=s' })).toBe(false);
    expect(isDenial('/oauth2/continue', { accept: false, postLogin: true })).toBe(false);
    expect(isDenial('/oauth2/consent', { accept: 'false' })).toBe(false);
    expect(isDenial('/oauth2/consent', { accept: 0 })).toBe(false);
    expect(isDenial('/oauth2/consent', {})).toBe(false);
    expect(isDenial('/oauth2/consent', undefined)).toBe(false);
  });
});
