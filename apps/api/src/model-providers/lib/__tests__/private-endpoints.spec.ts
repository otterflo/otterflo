import { describe, expect, it } from 'vitest';
import { isPrivateAddress, privateEndpointProblem } from '../private-endpoints.js';

describe('private model endpoints', () => {
  it('tells private, loopback and link-local addresses from public ones', () => {
    for (const address of [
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
    ]) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    for (const address of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '93.184.215.14', '2606:4700:4700::1111', '2a00:1450:4001::200e', '::ffff:8.8.8.8', '64:ff9b::808:808']) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });

  it("refuses every range Otterflo Cloud's web service refuses (contracts/web-tools.md, \"Addresses\")", () => {
    for (const address of [
      // The documentation networks, and the old 6to4 relays.
      '192.0.2.1',
      '198.51.100.9',
      '203.0.113.7',
      '192.88.99.1',
      // IPv4-translated, IPv4-compatible, local NAT64, discard.
      '::ffff:0:7f00:1',
      '::ffff:0:808:808',
      '::808:808',
      '64:ff9b:1::a00:7',
      '100::1',
      // Teredo and the other IETF assignments, documentation, 6to4 (whatever it carries), segment routing.
      '2001:0:4136:e378:8000:63bf:3fff:fdd2',
      '2001:1::1',
      '2001:db8::1',
      '3fff::1',
      '2002:808:808::',
      '5f00::1',
      // Outside 2000::/3: unallocated, so not on the internet.
      '4000::1',
      'e000::1',
    ]) {
      expect(isPrivateAddress(address), address).toBe(true);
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
