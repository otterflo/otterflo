import { describe, expect, it } from 'vitest';
import { reconnectMessage } from '../plugin-events.service.js';

describe('what an account that needs reconnecting says', () => {
  it('says a provider whose connector went is to be connected again once it is back, by its name', () => {
    expect(reconnectMessage('engine_changed', 'slack')).toBe('Otterflo Cloud changed how it connects Slack, so this sign-in ended. Reconnect Slack when it’s back in Settings › Plugins.');
    expect(reconnectMessage('engine_changed', 'google-ads')).toContain('Reconnect Google Ads when it’s back');
    expect(reconnectMessage('engine_changed', 'notion')).toContain('connects Notion');
  });

  it("says the connect service's other reasons in its words, and a plain line for one it doesn't know", () => {
    expect(reconnectMessage('revoked', 'notion')).toBe('Notion stopped this sign-in. Reconnect it.');
    expect(reconnectMessage('revoked_at_provider', 'notion')).toBe('The provider revoked Otterflo’s access. Reconnect it.');
    expect(reconnectMessage('app_replaced', 'notion')).toBe('Otterflo’s app for this provider changed. Reconnect it.');
    expect(reconnectMessage('something_new', 'notion')).toBe('The provider asks for the account to be connected again.');
    expect(reconnectMessage(null, 'notion')).toBe('The provider asks for the account to be connected again.');
  });
});
