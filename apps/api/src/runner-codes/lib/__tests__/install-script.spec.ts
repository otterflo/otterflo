import { describe, expect, it } from 'vitest';
import { installScriptFor } from '../install-script.js';

const SCRIPT = ['#!/bin/sh', 'set -eu', '# The Otterflo API this script is for.', 'DEFAULT_API_URL="https://api.otterflo.com"', 'API_URL=${OTTERFLO_API_URL:-$DEFAULT_API_URL}', ''].join('\n');

describe('the install script', () => {
  it("names this deployment's API on its DEFAULT_API_URL line, and changes nothing else", () => {
    const served = installScriptFor(SCRIPT, 'http://api.otterflo.localhost:4300/');
    expect(served).toBe(SCRIPT.replace('https://api.otterflo.com', 'http://api.otterflo.localhost:4300'));
  });

  it('refuses an address that could break out of the quotes, and a script without the line', () => {
    expect(() => installScriptFor(SCRIPT, 'https://api.acme.example/$(id)')).toThrow("can't go into the install script");
    expect(() => installScriptFor(SCRIPT, 'https://api.acme.example/"')).toThrow();
    expect(() => installScriptFor('#!/bin/sh\n', 'https://api.acme.example')).toThrow('no DEFAULT_API_URL= line');
  });
});
