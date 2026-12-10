import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isPrivateAddress, privateEndpointProblem } from '../private-endpoints.js';

// The cases every side's tests read (packages/net-policy/cases.json): the runner's, the web app's
// and these, so a model endpoint, a web fetch and a database host are judged alike.
const cases = JSON.parse(readFileSync(new URL('../../../../../../packages/net-policy/cases.json', import.meta.url), 'utf8')) as {
  addresses: Array<{ address: string; private: boolean }>;
};

describe('private model endpoints', () => {
  it('has the shared cases', () => {
    expect(cases.addresses.filter((one) => one.private).length).toBeGreaterThan(40);
    expect(cases.addresses.filter((one) => !one.private).length).toBeGreaterThan(30);
  });

  it.each(cases.addresses.map((one) => [one.address, one.private] as const))('%s is private: %s', (address, isPrivate) => {
    expect(isPrivateAddress(address)).toBe(isPrivate);
  });

  it("refuses what isn't an address, rather than let it through", () => {
    for (const text of ['not an address', '', '[::1]', '01.2.3.4', '256.1.1.1', '1::2::3', '::ffff:01.2.3.4']) {
      expect(isPrivateAddress(text), text).toBe(true);
    }
  });

  it('checks every address a host resolves to', async () => {
    const resolve = (addresses: string[]) => async () => addresses;
    expect(await privateEndpointProblem('https://models.example.com/v1', resolve(['93.184.215.14']))).toBeNull();
    expect(await privateEndpointProblem('https://models.example.com/v1', resolve(['93.184.215.14', '10.0.0.4']))).toBe(
      "models.example.com (10.0.0.4) is on a private network. This server doesn't allow model endpoints on private networks.",
    );
    expect(await privateEndpointProblem('http://127.0.0.1:11434/v1', resolve([]))).toMatch(/^127\.0\.0\.1 is on a private network/);
    expect(await privateEndpointProblem('http://[::1]:8080/v1', resolve([]))).toMatch(/^::1 is on a private network/);
    // The URL parser turns numeric hosts into dotted ones, so these can't slip through.
    expect(await privateEndpointProblem('http://2130706433/v1', resolve([]))).toMatch(/^127\.0\.0\.1 is on a private network/);
    expect(await privateEndpointProblem('http://0x7f.1/v1', resolve([]))).toMatch(/^127\.0\.0\.1 is on a private network/);
    expect(await privateEndpointProblem('http://nowhere.example/v1', () => Promise.reject(new Error('ENOTFOUND')))).toBe(
      'The address of nowhere.example could not be found.',
    );
    expect(await privateEndpointProblem('http://localhost:11434/v1')).toMatch(/^localhost \((127\.0\.0\.1|::1)\) is on a private network/);
  });
});
