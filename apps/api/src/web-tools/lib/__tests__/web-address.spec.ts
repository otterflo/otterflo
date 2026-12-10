import { describe, expect, it } from 'vitest';
import type { Resolve } from '../../../model-providers/lib/private-endpoints.js';
import { isInternalName, parseWebAddress, redirectProblem, shownHost, webAddressProblem } from '../web-address.js';

/** A resolver that answers from a table, and fails for anything else. */
const table =
  (entries: Record<string, string[]>): Resolve =>
  async (host) => {
    const found = entries[host];
    if (!found) throw new Error(`ENOTFOUND ${host}`);
    return found;
  };

const resolve = table({
  'acme.example': ['203.0.113.7'],
  'www.acme.example': ['203.0.113.8', '2001:db8::8'],
  'sneaky.acme.example': ['203.0.113.9', '10.1.2.3'],
  'metadata.acme.example': ['169.254.169.254'],
  'mapped.acme.example': ['::ffff:127.0.0.1'],
  'empty.acme.example': [],
});

describe('the addresses web_fetch reads', () => {
  it('reads public http and https pages on the usual ports', async () => {
    expect(await webAddressProblem('https://acme.example/pricing', resolve)).toBeNull();
    expect(await webAddressProblem('http://www.acme.example:80/a?b=c#d', resolve)).toBeNull();
    expect(await webAddressProblem('https://www.acme.example:443/', resolve)).toBeNull();
    // A public address as a literal needs no lookup.
    expect(await webAddressProblem('https://203.0.113.20/', resolve)).toBeNull();
  });

  it('refuses other schemes, user names and passwords, and other ports', async () => {
    expect(await webAddressProblem('ftp://acme.example/file', resolve)).toMatchObject({ kind: 'scheme', message: 'Only http and https addresses are read, not ftp.' });
    expect(await webAddressProblem('file:///etc/passwd', resolve)).toMatchObject({ kind: 'scheme' });
    expect(await webAddressProblem('https://alex:secret@acme.example/', resolve)).toMatchObject({ kind: 'credentials', message: 'Addresses with a user name or password are not read.' });
    expect(await webAddressProblem('https://acme.example:8443/', resolve)).toMatchObject({ kind: 'port', message: 'Only the usual ports are read (80 and 443), not 8443.' });
    expect(await webAddressProblem('not an address', resolve)).toMatchObject({ kind: 'invalid' });
  });

  it('refuses internal names: localhost, internal suffixes and names of one label', async () => {
    for (const url of ['http://localhost/', 'http://LOCALHOST./admin', 'http://app.localhost/', 'http://printer.local/', 'http://metadata.google.internal/computeMetadata/v1/', 'http://wiki.corp/', 'http://router.lan/', 'http://nas.home.arpa/', 'http://intranet.intranet/', 'http://db/', 'http://wiki:80/']) {
      expect(await webAddressProblem(url, resolve), url).toMatchObject({ kind: 'internal_name' });
    }
    expect((await webAddressProblem('http://db/', resolve))?.message).toBe("db is an internal address, so it isn't read.");
    expect([isInternalName('acme.example'), isInternalName('localhost'), isInternalName('a.b.internal'), isInternalName('10.0.0.1'), isInternalName('internalfoo.example')]).toEqual([false, true, true, false, false]);
  });

  it('refuses private, loopback, link-local and other non-public addresses, as literals or as what a name resolves to', async () => {
    for (const url of ['http://127.0.0.1/', 'http://10.0.0.7/admin', 'http://192.168.1.1/', 'http://172.16.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://[fd00:ec2::254]/', 'http://[::ffff:10.0.0.1]/', 'http://0.0.0.0/', 'http://100.64.0.1/']) {
      expect(await webAddressProblem(url, resolve), url).toMatchObject({ kind: 'private_network' });
    }
    // Any private address refuses the name: the reader may pick any of them.
    expect(await webAddressProblem('https://sneaky.acme.example/', resolve)).toMatchObject({ kind: 'private_network', host: 'sneaky.acme.example', message: "sneaky.acme.example is on a private network, so it isn't read." });
    expect(await webAddressProblem('https://metadata.acme.example/', resolve)).toMatchObject({ kind: 'private_network' });
    expect(await webAddressProblem('https://mapped.acme.example/', resolve)).toMatchObject({ kind: 'private_network' });
  });

  it('refuses a name that does not resolve', async () => {
    expect(await webAddressProblem('https://nowhere.acme.example/', resolve)).toMatchObject({ kind: 'not_found', message: 'The address of nowhere.acme.example could not be found.' });
    expect(await webAddressProblem('https://empty.acme.example/', resolve)).toMatchObject({ kind: 'not_found' });
  });

  it('checks where a page ended up and each hop, but lets a hop it cannot find pass', async () => {
    expect(await redirectProblem(['https://acme.example/a', 'https://www.acme.example/b'], resolve)).toBeNull();
    expect(await redirectProblem(['https://acme.example/a', 'http://10.0.0.7/admin'], resolve)).toMatchObject({ kind: 'private_network', host: '10.0.0.7' });
    expect(await redirectProblem(['http://localhost:80/'], resolve)).toMatchObject({ kind: 'internal_name' });
    expect(await redirectProblem(['https://nowhere.acme.example/'], resolve)).toBeNull();
  });

  it('parses the form alone, and names hosts as people read them', () => {
    expect('url' in parseWebAddress('  https://acme.example/x  ')).toBe(true);
    expect([shownHost('https://www.acme.example/pricing'), shownHost('http://[2001:db8::1]/'), shownHost('nonsense')]).toEqual(['acme.example', '2001:db8::1', 'nonsense']);
  });
});
