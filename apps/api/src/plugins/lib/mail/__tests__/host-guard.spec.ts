import { describe, expect, it } from 'vitest';
import { MailProblemError } from '../checks.js';
import { normalizeMailHost, resolveMailHost } from '../host-guard.js';

const noDns = async (): Promise<string[]> => {
  throw new Error('no DNS in tests');
};
const answers = (addresses: string[]) => async () => addresses;

const refusal = async (host: string, resolve = noDns) => {
  try {
    await resolveMailHost(host, { allowPrivateHosts: false, resolve });
  } catch (error) {
    return error;
  }
  return null;
};

describe('resolveMailHost', () => {
  it.each([
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.20',
    '127.0.0.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    '[::1]',
    'fd12:3456::1',
    'fc00::5',
    'fe80::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.0.0.1',
    '[::ffff:192.168.0.1]',
  ])('refuses the private address %s', async (host) => {
    const error = await refusal(host);
    expect(error).toBeInstanceOf(MailProblemError);
    expect(error).toMatchObject({ problem: 'host_not_allowed', cause: 'private_host' });
  });

  it('refuses a name that resolves to a private address, or to any among public ones', async () => {
    expect(await refusal('imap.acme.example', answers(['10.0.0.5']))).toMatchObject({ problem: 'host_not_allowed' });
    expect(await refusal('imap.acme.example', answers(['93.184.215.10', 'fd00::7']))).toMatchObject({ problem: 'host_not_allowed' });
    expect(await refusal('localhost', answers(['127.0.0.1', '::1']))).toMatchObject({ problem: 'host_not_allowed' });
  });

  it('allows a public address and connects to it, with the name for TLS', async () => {
    await expect(resolveMailHost('93.184.215.10', { allowPrivateHosts: false, resolve: noDns })).resolves.toEqual({
      host: '93.184.215.10',
      address: '93.184.215.10',
      servername: undefined,
    });
    await expect(resolveMailHost('[2606:4700:4700::1111]', { allowPrivateHosts: false, resolve: noDns })).resolves.toEqual({
      host: '2606:4700:4700::1111',
      address: '2606:4700:4700::1111',
      servername: undefined,
    });
    await expect(resolveMailHost('IMAP.Acme.Example.', { allowPrivateHosts: false, resolve: answers(['2606:4700:4700::1111', '93.184.215.10']) })).resolves.toEqual({
      host: 'imap.acme.example',
      address: '93.184.215.10',
      servername: 'imap.acme.example',
    });
    await expect(resolveMailHost('imap.acme.example', { allowPrivateHosts: false, resolve: answers(['2606:4700:4700::1111']) })).resolves.toMatchObject({
      address: '2606:4700:4700::1111',
    });
  });

  it('allows private hosts when they are allowed', async () => {
    await expect(resolveMailHost('127.0.0.1', { allowPrivateHosts: true, resolve: noDns })).resolves.toMatchObject({ address: '127.0.0.1' });
    await expect(resolveMailHost('mail.acme.internal', { allowPrivateHosts: true, resolve: answers(['10.0.0.5']) })).resolves.toEqual({
      host: 'mail.acme.internal',
      address: '10.0.0.5',
      servername: 'mail.acme.internal',
    });
  });

  it('says a name that does not resolve is unreachable', async () => {
    expect(await refusal('imap.acme.example')).toMatchObject({ problem: 'unreachable', cause: 'not_found' });
    expect(await refusal('imap.acme.example', answers([]))).toMatchObject({ problem: 'unreachable', cause: 'not_found' });
    expect(await refusal('imap acme example')).toMatchObject({ problem: 'unreachable', cause: 'not_found' });
  });

  it('gives up on a slow resolver', async () => {
    const slow = () => new Promise<string[]>((resolve) => setTimeout(() => resolve(['93.184.215.10']), 1_000));
    await expect(resolveMailHost('imap.acme.example', { allowPrivateHosts: false, resolve: slow, timeoutMs: 10 })).rejects.toMatchObject({ problem: 'unreachable' });
  });
});

describe('normalizeMailHost', () => {
  it('tidies a host as typed', () => {
    expect(normalizeMailHost(' Mail.Acme.Example. ')).toBe('mail.acme.example');
    expect(normalizeMailHost('[2001:DB8::1]')).toBe('2001:db8::1');
  });
});
