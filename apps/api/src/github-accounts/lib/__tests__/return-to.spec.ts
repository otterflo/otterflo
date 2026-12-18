import { describe, expect, it } from 'vitest';
import { backTo, isReturnTo } from '../return-to.js';

describe('returnTo', () => {
  it('takes a path of the web app', () => {
    expect(isReturnTo('/w/acme/settings/connected-accounts')).toBe(true);
    expect(isReturnTo('/w/acme/repos/api-1/pulls/318?tab=files')).toBe(true);
  });

  it('refuses anything that could leave the web app', () => {
    for (const value of [
      '',
      '/',
      '/settings',
      'w/acme',
      '//evil.example/w/acme',
      '/w//evil.example',
      '/w/acme\\..\\x',
      'https://evil.example/w/acme',
      'javascript:alert(1)',
      '/w/acme\nSet-Cookie: x',
      `/w/${'a'.repeat(2000)}`,
      42,
      null,
    ]) {
      expect(isReturnTo(value), String(value)).toBe(false);
    }
  });

  it('goes back with the outcome added to its query, replacing an older one', () => {
    expect(backTo('http://localhost:4301/', '/w/acme/settings/connected-accounts', { github_account: 'connected' })).toBe(
      'http://localhost:4301/w/acme/settings/connected-accounts?github_account=connected',
    );
    expect(backTo('http://localhost:4301', '/w/acme/repos/a/pulls/3?tab=files&github_account=connected', { github_account: 'error', code: 'denied' })).toBe(
      'http://localhost:4301/w/acme/repos/a/pulls/3?tab=files&github_account=error&code=denied',
    );
  });
});
