import { describe, expect, it } from 'vitest';
import { appAccessTokenClaims, appTokenRateKey } from '../app-tokens.js';

const API = 'https://api.acme.example/';
const WS = '0B9C2F4E-1111-4A5B-9C3D-ACACACACACAC';

describe('app access tokens', () => {
  it('carries what an OAuth sign-in’s access token carries, for 10 minutes', () => {
    const now = Date.UTC(2026, 11, 3, 12, 0, 0);
    const claims = appAccessTokenClaims({
      apiPublicUrl: API,
      userId: 'user-1',
      workspaceId: WS,
      clientId: 'client-1',
      connectionId: 'connection-1',
      agent: 'claude-code',
      now,
    });
    expect(claims).toEqual({
      iss: 'https://api.acme.example/api/auth',
      sub: 'user-1',
      aud: `https://api.acme.example/mcp/w/${WS.toLowerCase()}`,
      azp: 'client-1',
      scope: 'workspace',
      iat: now / 1000,
      exp: now / 1000 + 600,
      ofc: 'connection-1',
      ws: WS.toLowerCase(),
      agent: 'claude-code',
    });
  });

  it('counts per client, per minute', () => {
    const minute = Date.UTC(2026, 11, 3, 12, 0, 0);
    expect(appTokenRateKey('client-1', minute)).toBe(appTokenRateKey('client-1', minute + 59_999));
    expect(appTokenRateKey('client-1', minute)).not.toBe(appTokenRateKey('client-1', minute + 60_000));
    expect(appTokenRateKey('client-1', minute)).not.toBe(appTokenRateKey('client-2', minute));
  });
});
