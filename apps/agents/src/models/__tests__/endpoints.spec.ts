import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../env.js';
import { isPrivateAddress, privateEndpointProblem } from '../endpoints.js';

const base = { AGENTS_SERVICE_TOKEN: 'a-local-only-token', REDIS_URL: 'redis://localhost:4379', DATABASE_URL: 'postgres://x/y' };

describe('private model endpoints', () => {
  it('are allowed unless ALLOW_PRIVATE_MODEL_ENDPOINTS is false', () => {
    expect(parseEnv(base).ALLOW_PRIVATE_MODEL_ENDPOINTS).toBe(true);
    expect(parseEnv({ ...base, ALLOW_PRIVATE_MODEL_ENDPOINTS: 'False' }).ALLOW_PRIVATE_MODEL_ENDPOINTS).toBe(false);
    expect(() => parseEnv({ ...base, ALLOW_PRIVATE_MODEL_ENDPOINTS: 'maybe' })).toThrow(/ALLOW_PRIVATE_MODEL_ENDPOINTS: must be true or false/);
  });

  it('tells private addresses from public ones, as the API does', () => {
    for (const address of ['127.0.0.1', '10.0.0.4', '172.20.1.1', '192.168.0.9', '169.254.169.254', '100.100.100.200', '::1', 'fd00:ec2::254', '::ffff:127.0.0.1']) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    for (const address of ['8.8.8.8', '203.0.113.7', '2606:4700:4700::1111']) expect(isPrivateAddress(address), address).toBe(false);
  });

  it('checks the address a model endpoint resolves to when it is called', async () => {
    expect(await privateEndpointProblem('http://127.0.0.1:11434/v1')).toMatch(/^127\.0\.0\.1 is on a private network/);
    expect(await privateEndpointProblem('https://models.example.com/v1', async () => ['10.1.2.3'])).toMatch(/^models\.example\.com \(10\.1\.2\.3\) is on a private network/);
    expect(await privateEndpointProblem('https://models.example.com/v1', async () => ['203.0.113.7'])).toBeNull();
  });
});
