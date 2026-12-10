import { readFileSync } from 'node:fs';
import { isInternalName } from '@otterflo/net-policy';
import { describe, expect, it } from 'vitest';
import type { Resolve } from '../../../model-providers/lib/private-endpoints.js';
import { checkWebAddress, LOOKUP_DEADLINE_MS, LookupGate, LOOKUPS_AT_ONCE, parseWebAddress, redirectProblem, shownHost, webAddressProblem } from '../web-address.js';

// The host names every side's tests read (packages/net-policy/cases.json).
const cases = JSON.parse(readFileSync(new URL('../../../../../../packages/net-policy/cases.json', import.meta.url), 'utf8')) as {
  hosts: Array<{ host: string; internal: boolean }>;
};

/** A resolver that answers from a table, and fails for anything else. */
const table =
  (entries: Record<string, string[]>): Resolve =>
  async (host) => {
    const found = entries[host];
    if (!found) throw new Error(`ENOTFOUND ${host}`);
    return found;
  };

const resolve = table({
  'acme.example': ['93.184.215.14'],
  'www.acme.example': ['93.184.215.15', '2606:4700:4700::1111'],
  'sneaky.acme.example': ['93.184.215.16', '10.1.2.3'],
  'docs.acme.example': ['93.184.215.17', '192.0.2.10'],
  'metadata.acme.example': ['169.254.169.254'],
  'mapped.acme.example': ['::ffff:127.0.0.1'],
  'teredo.acme.example': ['2001:0:4136:e378:8000:63bf:3fff:fdd2'],
  'empty.acme.example': [],
});

describe('the addresses web_fetch reads', () => {
  it('reads public http and https pages on the usual ports', async () => {
    expect(await webAddressProblem('https://acme.example/pricing', resolve)).toBeNull();
    expect(await webAddressProblem('http://www.acme.example:80/a?b=c#d', resolve)).toBeNull();
    expect(await webAddressProblem('https://www.acme.example:443/', resolve)).toBeNull();
    // A public address as a literal needs no lookup.
    expect(await webAddressProblem('https://93.184.215.20/', resolve)).toBeNull();
  });

  it('answers the address as this server parsed it, which is what goes to the web service', async () => {
    expect(await checkWebAddress('  https://ACME.example:443/a/../b?c=d#e ', resolve)).toEqual({ href: 'https://acme.example/b?c=d#e', host: 'acme.example' });
    // A backslash is a path separator to this parser: forwarding the text as written would let another parser read
    // the metadata address as the host, so only the parsed address goes out.
    expect(await checkWebAddress('https://acme.example\\@169.254.169.254/x', resolve)).toEqual({ href: 'https://acme.example/@169.254.169.254/x', host: 'acme.example' });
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

  it.each(cases.hosts.map((one) => [one.host, one.internal] as const))('reads %s as an internal name: %s, as every side does', async (host, internal) => {
    const problem = await webAddressProblem(`https://${host}/`, table({ [host.toLowerCase().replace(/\.+$/, '')]: ['93.184.215.14'], [host.toLowerCase()]: ['93.184.215.14'] }));
    expect(problem?.kind === 'internal_name').toBe(internal);
    if (!internal) expect(problem).toBeNull();
  });

  it('refuses private, loopback, link-local, documentation and other non-public addresses, as literals or as what a name resolves to', async () => {
    for (const url of [
      'http://127.0.0.1/',
      'http://10.0.0.7/admin',
      'http://192.168.1.1/',
      'http://172.16.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
      'http://[fd00:ec2::254]/',
      'http://[::ffff:10.0.0.1]/',
      'http://[::ffff:0:7f00:1]/',
      'http://[64:ff9b:1::a00:7]/',
      'http://[2001:db8::1]/',
      'http://[4000::1]/',
      'http://192.0.2.1/',
      'http://0.0.0.0/',
      'http://100.64.0.1/',
    ]) {
      expect(await webAddressProblem(url, resolve), url).toMatchObject({ kind: 'private_network' });
    }
    // Any private address refuses the name: the reader may pick any of them.
    expect(await webAddressProblem('https://sneaky.acme.example/', resolve)).toMatchObject({ kind: 'private_network', host: 'sneaky.acme.example', message: "sneaky.acme.example is on a private network, so it isn't read." });
    for (const host of ['docs', 'metadata', 'mapped', 'teredo']) {
      expect(await webAddressProblem(`https://${host}.acme.example/`, resolve), host).toMatchObject({ kind: 'private_network' });
    }
  });

  it('refuses a name that does not resolve', async () => {
    expect(await webAddressProblem('https://nowhere.acme.example/', resolve)).toMatchObject({ kind: 'not_found', message: 'The address of nowhere.acme.example could not be found.' });
    expect(await webAddressProblem('https://empty.acme.example/', resolve)).toMatchObject({ kind: 'not_found' });
  });

  it('checks where a page ended up and each hop; a hop it cannot find passes, unless strict', async () => {
    expect(await redirectProblem(['https://acme.example/a', 'https://www.acme.example/b'], resolve)).toBeNull();
    expect(await redirectProblem(['https://acme.example/a', 'http://10.0.0.7/admin'], resolve)).toMatchObject({ kind: 'private_network', host: '10.0.0.7' });
    expect(await redirectProblem(['http://localhost:80/'], resolve)).toMatchObject({ kind: 'internal_name' });
    expect(await redirectProblem(['https://nowhere.acme.example/'], resolve)).toBeNull();
    // A server's own web service: a hop this server can't look up refuses the page.
    expect(await redirectProblem(['https://nowhere.acme.example/'], resolve, { strict: true })).toMatchObject({ kind: 'not_found' });
    expect(await redirectProblem(['https://acme.example/'], resolve, { strict: true })).toBeNull();
  });

  it('parses the form alone, and names hosts as people read them', () => {
    expect('url' in parseWebAddress('  https://acme.example/x  ')).toBe(true);
    expect([shownHost('https://www.acme.example/pricing'), shownHost('http://[2606:4700:4700::1111]/'), shownHost('nonsense')]).toEqual(['acme.example', '2606:4700:4700::1111', 'nonsense']);
  });
});

describe('looking names up', () => {
  it('runs a few lookups at once, within a deadline, and says busy when no turn came in time', async () => {
    expect([LOOKUPS_AT_ONCE, LOOKUP_DEADLINE_MS]).toEqual([8, 5_000]);
    const gate = new LookupGate({ atOnce: 2, deadlineMs: 80 });
    const pending: Array<(addresses: string[]) => void> = [];
    const slow: Resolve = () => new Promise<string[]>((done) => pending.push(done));
    const all = Promise.allSettled([gate.lookup(slow, 'a.acme.example'), gate.lookup(slow, 'b.acme.example'), gate.lookup(slow, 'c.acme.example')]);
    expect(gate.load).toEqual({ active: 2, waiting: 1 });
    // The two running past their deadline fail; the third never got a turn in time.
    const [first, second, third] = await all;
    expect([first, second, third].map((result) => (result.status === 'rejected' ? String(result.reason) : 'answered'))).toEqual([
      'Error: ETIMEOUT a.acme.example',
      'Error: ETIMEOUT b.acme.example',
      'Error: Too many lookups at once.',
    ]);
    // A query past its deadline keeps its turn until it ends: it is still in flight.
    expect(gate.load).toEqual({ active: 2, waiting: 0 });
    for (const done of pending) done(['93.184.215.14']);
    await new Promise((settled) => setImmediate(settled));
    expect(gate.load).toEqual({ active: 0, waiting: 0 });
    const quick: Resolve = async () => ['93.184.215.14'];
    expect(await gate.lookup(quick, 'acme.example')).toEqual(['93.184.215.14']);
  });

  it('turns a lookup that takes too long into not found, and one with no turn into busy', async () => {
    const never: Resolve = () => new Promise<string[]>(() => undefined);
    const gate = new LookupGate({ atOnce: 1, deadlineMs: 30 });
    const [hung, queued] = await Promise.all([checkWebAddress('https://hung.acme.example/', never, gate), checkWebAddress('https://queued.acme.example/', never, gate)]);
    expect(hung).toEqual({ problem: { kind: 'not_found', host: 'hung.acme.example', message: 'The address of hung.acme.example could not be found.' } });
    expect(queued).toEqual({ problem: { kind: 'busy', host: 'queued.acme.example', message: 'Too many web calls at once. Wait a minute and try again.' } });
  });
});
