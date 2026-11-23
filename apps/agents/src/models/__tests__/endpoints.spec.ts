import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../env.js';
import { isPrivateAddress, privateEndpointProblem } from '../endpoints.js';

const base = { AGENTS_SERVICE_TOKEN: 'a-local-only-token', REDIS_URL: 'redis://localhost:4379', DATABASE_URL: 'postgres://x/y' };

/**
 * The API's table (apps/api/src/model-providers/lib/__tests__/private-endpoints.spec.ts), run
 * against this copy: the API checks a provider when it is saved, the worker before each call,
 * and the two must agree.
 */
const PRIVATE = [
  '127.0.0.1',
  '127.8.9.10',
  '10.1.2.3',
  '172.16.0.1',
  '172.31.255.255',
  '192.168.1.20',
  '169.254.169.254',
  '100.100.100.200',
  '0.0.0.0',
  '224.0.0.1',
  '255.255.255.255',
  '::',
  '::1',
  'fe80::1',
  'fe80::1%en0',
  'fd00:ec2::254',
  'fc00::5',
  '::ffff:127.0.0.1',
  '::ffff:7f00:1',
  '::ffff:10.0.0.1',
  '::127.0.0.1',
  '64:ff9b::a9fe:a9fe',
  '2002:c0a8:0101::1',
  'not an address',
];
const PUBLIC = ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '203.0.113.7', '2606:4700:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808'];

describe('private model endpoints', () => {
  it('are allowed unless ALLOW_PRIVATE_MODEL_ENDPOINTS is false', () => {
    expect(parseEnv(base).ALLOW_PRIVATE_MODEL_ENDPOINTS).toBe(true);
    expect(parseEnv({ ...base, ALLOW_PRIVATE_MODEL_ENDPOINTS: 'False' }).ALLOW_PRIVATE_MODEL_ENDPOINTS).toBe(false);
    expect(() => parseEnv({ ...base, ALLOW_PRIVATE_MODEL_ENDPOINTS: 'maybe' })).toThrow(/ALLOW_PRIVATE_MODEL_ENDPOINTS: must be true or false/);
  });

  it("tells private addresses from public ones, by the API's own table", () => {
    for (const address of PRIVATE) expect(isPrivateAddress(address), address).toBe(true);
    for (const address of PUBLIC) expect(isPrivateAddress(address), address).toBe(false);
  });

  it("is the same code as the API's copy", () => {
    // The part that decides: the blocked ranges and isPrivateAddress. A change to one copy must go to both.
    const decides = (path: string | URL) => {
      const source = readFileSync(path, 'utf8');
      const start = source.indexOf('const blocked = new BlockList();');
      const end = source.indexOf('export type Resolve');
      expect(start, String(path)).toBeGreaterThan(-1);
      expect(end, String(path)).toBeGreaterThan(start);
      return source.slice(start, end);
    };
    const api = new URL('../../../../api/src/model-providers/lib/private-endpoints.ts', import.meta.url);
    expect(decides(new URL('../endpoints.ts', import.meta.url))).toBe(decides(api));
  });

  it('checks every address a host resolves to, as the API does', async () => {
    const resolve = (addresses: string[]) => async () => addresses;
    expect(await privateEndpointProblem('https://models.example.com/v1', resolve(['203.0.113.7']))).toBeNull();
    expect(await privateEndpointProblem('https://models.example.com/v1', resolve(['203.0.113.7', '10.0.0.4']))).toBe(
      "models.example.com (10.0.0.4) is on a private network. This server doesn't allow model endpoints on private networks.",
    );
    expect(await privateEndpointProblem('http://127.0.0.1:11434/v1', resolve([]))).toMatch(/^127\.0\.0\.1 is on a private network/);
    expect(await privateEndpointProblem('http://[::1]:8080/v1', resolve([]))).toMatch(/^::1 is on a private network/);
    // The URL parser turns numeric hosts into dotted ones, so these can't slip through.
    expect(await privateEndpointProblem('http://2130706433/v1', resolve([]))).toMatch(/^127\.0\.0\.1 is on a private network/);
    expect(await privateEndpointProblem('http://0x7f.1/v1', resolve([]))).toMatch(/^127\.0\.0\.1 is on a private network/);
    expect(await privateEndpointProblem('http://nowhere.example/v1', () => Promise.reject(new Error('ENOTFOUND')))).toBe('The address of nowhere.example could not be found.');
    expect(await privateEndpointProblem('http://localhost:11434/v1')).toMatch(/^localhost \((127\.0\.0\.1|::1)\) is on a private network/);
  });
});
