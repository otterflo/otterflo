import { describe, expect, it } from 'vitest';
import { deviceKey, deviceName } from '../device-name.js';

const UA = {
  chromeMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15',
  firefoxWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0',
  edgeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1',
  chromeIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0.0.0 Mobile/15E148 Safari/604.1',
  chromeAndroid:
    'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0',
  chromeOs: 'Mozilla/5.0 (X11; CrOS x86_64 16181.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  operaWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 OPR/125.0.0.0',
  safariIpad:
    'Mozilla/5.0 (iPad; CPU OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1',
};

describe('device names', () => {
  it('names a browser and its system', () => {
    expect(deviceName(UA.chromeMac)).toBe('Chrome on macOS');
    expect(deviceName(UA.safariMac)).toBe('Safari on macOS');
    expect(deviceName(UA.firefoxWindows)).toBe('Firefox on Windows');
    expect(deviceName(UA.edgeWindows)).toBe('Edge on Windows');
    expect(deviceName(UA.operaWindows)).toBe('Opera on Windows');
    expect(deviceName(UA.safariIphone)).toBe('Safari on iPhone');
    expect(deviceName(UA.chromeIphone)).toBe('Chrome on iPhone');
    expect(deviceName(UA.safariIpad)).toBe('Safari on iPad');
    expect(deviceName(UA.chromeAndroid)).toBe('Chrome on Android');
    expect(deviceName(UA.firefoxLinux)).toBe('Firefox on Linux');
    expect(deviceName(UA.chromeOs)).toBe('Chrome on ChromeOS');
  });

  it("calls Otterflo's own app the Otterflo app", () => {
    expect(deviceName(`${UA.chromeMac} Otterflo/0.1.0`)).toBe('the Otterflo app');
    expect(deviceName('Otterflo-Desktop/1.0 (Macintosh)')).toBe('the Otterflo app');
  });

  it('falls back when the user agent says little', () => {
    expect(deviceName(null)).toBe('Unknown device');
    expect(deviceName('  ')).toBe('Unknown device');
    expect(deviceName('curl/8.9.1')).toBe('Unknown device');
    expect(deviceName('SomeTool/1.0 (Windows NT 10.0)')).toBe('A browser on Windows');
  });

  it('keys a device by its whole user agent', () => {
    expect(deviceKey(` ${UA.chromeMac} `)).toBe(UA.chromeMac);
    expect(deviceKey(null)).toBe('');
  });

  it('names a desktop sign-in session after its device, one device per name', () => {
    const ua = "Otterflo/0.4.0 (macOS; Priya's Mac)";
    expect(deviceName(ua, "Priya's Mac")).toBe("the Otterflo app on Priya's Mac");
    expect(deviceKey(ua, "Priya's Mac")).toBe(deviceKey("Otterflo/0.5.0 (macOS; Priya's Mac)", "Priya's Mac"));
    expect(deviceKey(ua, "Priya's Mac")).not.toBe(deviceKey(ua, null));
    // Without the session's device, the user agent alone says only that it is the app.
    expect(deviceName(ua, null)).toBe('the Otterflo app');
  });
});
