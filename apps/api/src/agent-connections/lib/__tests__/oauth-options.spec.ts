import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { ACCESS_TOKEN_SECONDS, OAUTH_BROWSER_ROUTES, REFRESH_REUSE_SECONDS } from '../connection-types.js';
import { OAUTH_COLUMNS, OAUTH_TABLES, oauthServerPlugins } from '../oauth-options.js';

const plugins = oauthServerPlugins({
  apiPublicUrl: 'https://api.acme.example/',
  webUrl: 'https://app.acme.example',
  pool: new pg.Pool({ connectionString: 'postgres://user:pass@localhost:1/none', max: 1 }),
});
const optionsOf = (id: string) => (plugins.find((plugin) => plugin.id === id) as unknown as { options: Record<string, any> }).options;

describe('the OAuth server for agents', () => {
  it('is the JWT plugin, the OAuth provider and Client ID Metadata Documents', () => {
    expect(plugins.map((plugin) => plugin.id)).toEqual(['jwt', 'oauth-provider', 'cimd']);
  });

  it('issues 10-minute JWTs as the issuer, and hands none to page scripts', () => {
    const jwt = optionsOf('jwt');
    expect(jwt.disableSettingJwtHeader).toBe(true);
    expect(jwt.jwt).toMatchObject({ issuer: 'https://api.acme.example/api/auth', expirationTime: `${ACCESS_TOKEN_SECONDS}s` });
  });

  it('sets the provider as the contract says', () => {
    const provider = optionsOf('oauth-provider');
    expect(provider).toMatchObject({
      loginPage: 'https://app.acme.example/authorize',
      consentPage: 'https://app.acme.example/authorize',
      scopes: ['workspace', 'offline_access'],
      enforcePerClientResources: false,
      grantTypes: ['authorization_code', 'refresh_token'],
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: 'infer',
      accessTokenExpiresIn: ACCESS_TOKEN_SECONDS,
      refreshTokenReuseInterval: REFRESH_REUSE_SECONDS,
      rateLimit: { register: { window: 3600, max: 10 } },
    });
    expect(provider.postLogin.page).toBe('https://app.acme.example/authorize');
    // Nothing seeded at start: it would fail every request while its table is missing.
    expect(provider.resources).toBeUndefined();
  });

  it('maps every model to its table, and requirePKCE to require_pkce', () => {
    expect(Object.values(OAUTH_TABLES).every((table) => /^[a-z_]+$/.test(table))).toBe(true);
    expect(OAUTH_COLUMNS.oauthClient.requirePKCE).toBe('require_pkce');
    expect(OAUTH_COLUMNS.oauthRefreshToken.referenceId).toBe('reference_id');
  });

  it('opens only the routes agents and the consent page call', () => {
    expect(OAUTH_BROWSER_ROUTES).not.toContain('/oauth2/get-consents');
    expect(OAUTH_BROWSER_ROUTES).not.toContain('/oauth2/delete-consent');
    expect(OAUTH_BROWSER_ROUTES).not.toContain('/oauth2/create-client');
    expect(OAUTH_BROWSER_ROUTES).toContain('/oauth2/continue');
  });
});
