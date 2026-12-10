import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../../config/lib/env.js';
import { routerClassifierFrom } from '../router-classifier.js';

const base = {
  API_PUBLIC_URL: 'http://localhost:4302',
  WEB_URL: 'http://localhost:4301',
  DATABASE_URL: 'postgres://otterflo:otterflo@localhost:4332/otterflo',
  REDIS_URL: 'redis://localhost:4379',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  STORAGE_INTERNAL_URL: 'http://localhost:4303',
  STORAGE_PUBLIC_URL: 'http://localhost:4303',
  STORAGE_SERVICE_TOKEN: 'local-only-service-token',
};
const KEY = 'ts-test-key-not-real';

describe("Auto's decision model from the environment", () => {
  it('is off unless set', () => {
    expect(routerClassifierFrom(parseEnv(base))).toBeNull();
  });

  it("reads TypeSafe's Jev with its default address", () => {
    const env = parseEnv({ ...base, ROUTER_CLASSIFIER_PROVIDER: 'typesafe', ROUTER_CLASSIFIER_MODEL: 'jev-latest', ROUTER_CLASSIFIER_KEY: KEY, ROUTER_CLASSIFIER_CENTS_PER_CALL: '0.05' });
    expect(routerClassifierFrom(env)).toEqual({
      provider: 'typesafe',
      id: 'jev-latest',
      api: 'typesafe-system-one',
      baseUrl: 'https://api.typesafe.ai/v1',
      apiKey: KEY,
      centsPerCall: 0.05,
    });
  });

  it('takes another provider at its own address', () => {
    const env = parseEnv({
      ...base,
      ROUTER_CLASSIFIER_PROVIDER: 'openrouter',
      ROUTER_CLASSIFIER_MODEL: 'typesafe/jev-1.13',
      ROUTER_CLASSIFIER_BASE_URL: 'https://openrouter.ai/api/v1/',
      ROUTER_CLASSIFIER_KEY: KEY,
      ROUTER_CLASSIFIER_CENTS_PER_CALL: '0',
    });
    expect(routerClassifierFrom(env)).toMatchObject({ provider: 'openrouter', id: 'typesafe/jev-1.13', baseUrl: 'https://openrouter.ai/api/v1', centsPerCall: 0 });
  });

  it('refuses half a setting, an unknown address and a missing price, without printing the key', () => {
    const failure = (extra: Record<string, string>) => {
      try {
        parseEnv({ ...base, ...extra });
        return '';
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(failure({ ROUTER_CLASSIFIER_PROVIDER: 'typesafe', ROUTER_CLASSIFIER_MODEL: 'jev-latest' })).toContain('ROUTER_CLASSIFIER_KEY');
    const noAddress = failure({ ROUTER_CLASSIFIER_PROVIDER: 'openrouter', ROUTER_CLASSIFIER_MODEL: 'jev', ROUTER_CLASSIFIER_KEY: KEY, ROUTER_CLASSIFIER_CENTS_PER_CALL: '1' });
    expect(noAddress).toContain('ROUTER_CLASSIFIER_BASE_URL');
    expect(noAddress).not.toContain(KEY);
    expect(failure({ ROUTER_CLASSIFIER_PROVIDER: 'typesafe', ROUTER_CLASSIFIER_MODEL: 'jev-latest', ROUTER_CLASSIFIER_KEY: KEY })).toContain('ROUTER_CLASSIFIER_CENTS_PER_CALL');
  });
});
