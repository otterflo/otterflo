import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkHost, normalizeWebsite, WebsiteError } from '../website.js';

// The host names every side's tests read (packages/net-policy/cases.json): a company's website is
// never a name only a private network answers.
const cases = JSON.parse(readFileSync(new URL('../../../../../../packages/net-policy/cases.json', import.meta.url), 'utf8')) as {
  hosts: Array<{ host: string; internal: boolean }>;
};

describe("a company's website", () => {
  it.each(cases.hosts.map((one) => [one.host, one.internal] as const))('refuses %s when it is an internal name (%s)', (host, internal) => {
    expect(checkHost(host) !== null).toBe(internal);
    if (internal) expect(() => normalizeWebsite(host)).toThrow(WebsiteError);
    else expect(normalizeWebsite(host).url).toBe(`https://${host.toLowerCase().replace(/\.$/, '')}/`);
  });

  it('says why: a private name, or a name of one label', () => {
    expect(checkHost('printer.local')).toBe('printer.local is not a public website.');
    expect(checkHost('db.localdomain')).toBe('db.localdomain is not a public website.');
    expect(checkHost('home.arpa')).toBe('home.arpa is not a public website.');
    expect(checkHost('LOCALHOST.')).toBe('localhost is not a public website.');
    expect(checkHost('acme')).toBe('acme is not a public website. Type a name such as acme.example.');
    expect(checkHost('local')).toBe('local is not a public website. Type a name such as acme.example.');
  });
});
