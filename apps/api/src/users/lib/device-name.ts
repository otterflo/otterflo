// What to call a signed-in device on Settings · Account, from its sessions' user agent:
// "Chrome on macOS", "Safari on iPhone". Framework-free.

/** Browsers by the token their user agent carries, checked in order: Chromium-based ones name themselves before "Chrome". */
const BROWSERS: Array<[RegExp, string]> = [
  [/\bEdg(?:e|A|iOS)?\//, 'Edge'],
  [/\bOPR\/|\bOpera\b/, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\bVivaldi\//, 'Vivaldi'],
  [/\bFirefox\/|\bFxiOS\//, 'Firefox'],
  [/\bChromium\//, 'Chromium'],
  [/\bChrome\/|\bCriOS\//, 'Chrome'],
  [/\bVersion\/[\d.]+.*\bSafari\//, 'Safari'],
];

/** Systems, checked in order: phones and tablets before the desktop systems their user agents also mention. */
const SYSTEMS: Array<[RegExp, string]> = [
  [/\biPhone\b|\biPod\b/, 'iPhone'],
  [/\biPad\b/, 'iPad'],
  [/\bAndroid\b/, 'Android'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bWindows\b/, 'Windows'],
  [/\bMacintosh\b|\bMac OS X\b/, 'macOS'],
  [/\bLinux\b/, 'Linux'],
];

/**
 * One device per user agent: sessions from one browser on one machine are one device. Desktop
 * sign-in's sessions are one device per device name, whatever version of the app made them.
 */
export function deviceKey(userAgent: string | null | undefined, desktopDevice?: string | null): string {
  if (desktopDevice) return `desktop:${desktopDevice}`;
  return (userAgent ?? '').trim();
}

/**
 * A device's name: "the Otterflo app on Priya's Mac" for a session made by desktop sign-in
 * (contracts/desktop.md), else from its user agent: "Chrome on macOS", or "the Otterflo app" for
 * another user agent that names Otterflo. "Unknown device" when it says nothing useful.
 */
export function deviceName(userAgent: string | null | undefined, desktopDevice?: string | null): string {
  if (desktopDevice) return `the Otterflo app on ${desktopDevice}`;
  const ua = (userAgent ?? '').trim();
  if (!ua) return 'Unknown device';
  if (/otterflo/i.test(ua)) return 'the Otterflo app';
  const browser = BROWSERS.find(([pattern]) => pattern.test(ua))?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1];
  if (browser && system) return `${browser} on ${system}`;
  if (browser) return browser;
  if (system) return `A browser on ${system}`;
  return 'Unknown device';
}
