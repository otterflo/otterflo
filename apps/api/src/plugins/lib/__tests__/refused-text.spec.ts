import { describe, expect, it } from 'vitest';
import { refusedText } from '../refused-text.js';

describe('a provider refusing an account', () => {
  it('says to reconnect only when the connection lacks a permission', () => {
    expect(refusedText('Notion', "Alex's Notion", { missing: ['notion_write'] })).toBe("Alex's Notion doesn't allow this. Reconnect it to give Otterflo full access.");
  });

  it("passes on the provider's own words, on one line and cut short", () => {
    const said = refusedText('Google Search Console', 'acme.example', { missing: [], providerNote: "User does not have\nsufficient permission for site 'https://studio.example/'." });
    expect(said).toBe(`Google Search Console doesn't let acme.example do this: "User does not have sufficient permission for site 'https://studio.example/'." Check what the account can open there.`);
    expect(refusedText('Notion', 'Acme', { providerNote: 'x'.repeat(5_000) }).length).toBeLessThan(420);
  });

  it('answers without a note or an account too', () => {
    expect(refusedText('Bing Webmaster Tools', null, null)).toBe("Bing Webmaster Tools doesn't let this account do this. Check what the account can open there.");
  });
});
