import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../../config/lib/env.js';
import { classifierPriceKey, routerClassifierFrom } from '../router-classifier.js';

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
const OFF = "Auto's classifier is off and Auto uses its built-in heuristic";

/** The settings as the API starts with them: parsing never throws over them. */
const settings = (extra: Record<string, string>) => routerClassifierFrom(parseEnv({ ...base, ...extra }));

describe("Auto's decision model from the environment", () => {
  it('is off, with nothing to say, when nothing is set', () => {
    expect(settings({})).toEqual({ classifier: null, warnings: [] });
  });

  it("needs only the key: TypeSafe's newest Jev", () => {
    expect(settings({ ROUTER_CLASSIFIER_KEY: KEY })).toEqual({
      classifier: { provider: 'typesafe', id: 'jev-latest', api: 'typesafe-system-one', baseUrl: 'https://api.typesafe.ai/v1', apiKey: KEY },
      warnings: [],
    });
  });

  it('takes every setting when all are set, OpenRouter included', () => {
    expect(
      settings({ ROUTER_CLASSIFIER_PROVIDER: 'typesafe', ROUTER_CLASSIFIER_MODEL: 'jev-1.14', ROUTER_CLASSIFIER_BASE_URL: 'https://api.typesafe.ai/v1/', ROUTER_CLASSIFIER_KEY: KEY }),
    ).toEqual({
      classifier: { provider: 'typesafe', id: 'jev-1.14', api: 'typesafe-system-one', baseUrl: 'https://api.typesafe.ai/v1', apiKey: KEY },
      warnings: [],
    });
    expect(settings({ ROUTER_CLASSIFIER_PROVIDER: 'openrouter', ROUTER_CLASSIFIER_MODEL: 'typesafe/jev-1.13', ROUTER_CLASSIFIER_KEY: KEY }).classifier).toEqual({
      provider: 'openrouter',
      id: 'typesafe/jev-1.13',
      api: 'typesafe-system-one',
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: KEY,
    });
  });

  it('turns the classifier off with one warning when settings are partial, and never names the key', () => {
    const partial = settings({ ROUTER_CLASSIFIER_PROVIDER: 'typesafe', ROUTER_CLASSIFIER_MODEL: 'jev-latest' });
    expect(partial.classifier).toBeNull();
    expect(partial.warnings).toEqual([`ROUTER_CLASSIFIER_PROVIDER, ROUTER_CLASSIFIER_MODEL are set without ROUTER_CLASSIFIER_KEY, so ${OFF}.`]);
    const badAddress = settings({ ROUTER_CLASSIFIER_KEY: KEY, ROUTER_CLASSIFIER_BASE_URL: 'not a url' });
    expect(badAddress.classifier).toBeNull();
    expect(badAddress.warnings).toEqual([`ROUTER_CLASSIFIER_BASE_URL is not an http(s) address, so ${OFF}.`]);
    const unknownProvider = settings({ ROUTER_CLASSIFIER_KEY: KEY, ROUTER_CLASSIFIER_PROVIDER: 'acme-ai' });
    expect(unknownProvider.classifier).toBeNull();
    expect(unknownProvider.warnings[0]).toContain('not typesafe or openrouter');
    for (const result of [partial, badAddress, unknownProvider]) expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it('turns the classifier off for a model the price table lacks, so no call goes unpriced', () => {
    const unknown = settings({ ROUTER_CLASSIFIER_KEY: KEY, ROUTER_CLASSIFIER_MODEL: 'jev-9.9' });
    expect(unknown).toEqual({ classifier: null, warnings: [`ROUTER_CLASSIFIER_MODEL "jev-9.9" has no price in Otterflo's price table, so ${OFF}.`] });
    expect(settings({ ROUTER_CLASSIFIER_KEY: KEY, ROUTER_CLASSIFIER_MODEL: 'gpt-6-luna' }).classifier).toBeNull();
  });

  it('ignores the old price per call with a warning, and starts anyway', () => {
    const legacy = settings({ ROUTER_CLASSIFIER_KEY: KEY, ROUTER_CLASSIFIER_CENTS_PER_CALL: '0.05' });
    expect(legacy.classifier).toMatchObject({ provider: 'typesafe', id: 'jev-latest' });
    expect(legacy.warnings).toEqual([
      "ROUTER_CLASSIFIER_CENTS_PER_CALL is no longer read and can be removed: Auto's classifier is priced per token from the price table.",
    ]);
    // The deploy that failed: some settings, no price, no key. The API starts; the classifier is off.
    const failedDeploy = settings({ ROUTER_CLASSIFIER_PROVIDER: 'typesafe', ROUTER_CLASSIFIER_CENTS_PER_CALL: 'abc' });
    expect(failedDeploy.classifier).toBeNull();
    expect(failedDeploy.warnings).toHaveLength(2);
  });

  it('prices Jev as TypeSafe’s whichever service serves it', () => {
    expect(classifierPriceKey('jev-latest')).toBe('typesafe/jev-latest');
    expect(classifierPriceKey('typesafe/jev-1.14')).toBe('typesafe/jev-1.14');
    expect(classifierPriceKey('~typesafe/jev-latest')).toBe('typesafe/jev-latest');
  });
});
