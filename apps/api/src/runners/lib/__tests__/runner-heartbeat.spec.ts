import { describe, expect, it } from 'vitest';
import { belowMinVersion, cleanHealth, cleanMacState, cleanPower, cleanRelease, compareVersions, serverSignedOutMessage, updateRequiredMessage } from '../runner-heartbeat.js';

describe('heartbeat fields', () => {
  it("keeps a Mac's state and power, and drops what doesn't fit", () => {
    expect(cleanMacState('sleeping')).toBe('sleeping');
    expect(cleanMacState('napping')).toBeNull();
    expect(cleanPower({ source: 'battery', batteryPercent: 41, keepingAwake: true })).toEqual({ source: 'battery', batteryPercent: 41, keepingAwake: true });
    expect(cleanPower({ source: 'ac', batteryPercent: 140 })).toEqual({ source: 'ac', batteryPercent: null, keepingAwake: false });
    expect(cleanPower({ source: 'solar' })).toBeNull();
  });

  it("keeps a server's health, field by field", () => {
    expect(cleanHealth({ docker: 'ok', runtime: 'runsc', view: 'fuse', sessions: true, diskFreeMb: 20480, memoryFreeMb: 1500, images: { 'claude-code': 'ready', codex: 'pulling', 'Bad Name': 'ready', otterflo: 'gone' } })).toEqual({
      docker: 'ok',
      runtime: 'runsc',
      view: 'fuse',
      sessions: true,
      diskFreeMb: 20480,
      memoryFreeMb: 1500,
      images: { 'claude-code': 'ready', codex: 'pulling' },
    });
    expect(cleanHealth({ docker: 'maybe', diskFreeMb: -1 })).toMatchObject({ docker: null, diskFreeMb: null, images: {} });
    expect(cleanHealth('ok')).toBeNull();
  });

  it('says how to sign in on a server', () => {
    expect(serverSignedOutMessage('Claude Code', 'claude-code', 'alex-server')).toBe("Claude Code on alex-server isn't signed in. Run `sudo otterflo-runner sign-in claude` there.");
    expect(serverSignedOutMessage('Codex', 'codex', 'alex-server')).toContain('sign-in codex');
  });
});

describe('a release from the feed', () => {
  const sha = 'a'.repeat(64);
  it('keeps a well-formed release, its signature and its minimum version', () => {
    const release = { version: '0.4.0', minVersion: '0.3.0', assets: [{ arch: 'x86_64', url: 'https://releases.example/otterflo-runner-x86_64', sha256: sha }], signature: 'c2lnbmF0dXJlLW9mLXRoZS1yZWxlYXNl' };
    expect(cleanRelease(release)).toEqual(release);
  });

  it('refuses one that could not be checked', () => {
    expect(cleanRelease({ version: '0.4.0', assets: [] })).toBeNull();
    expect(cleanRelease({ version: '0.4.0', assets: [{ arch: 'riscv', url: 'https://x', sha256: sha }] })).toBeNull();
    expect(cleanRelease({ version: '0.4.0', assets: [{ arch: 'arm64', url: 'https://x', sha256: 'nothex' }] })).toBeNull();
    expect(cleanRelease({ version: '0.4.0; rm -rf', assets: [{ arch: 'arm64', url: 'https://x', sha256: sha }] })).toBeNull();
  });
});

describe('runner versions', () => {
  it('orders releases as numbers, pre-releases before their release, build data ignored', () => {
    const sorted = ['0.10.0', '0.4.0', '0.4.0-beta.2', '0.4.0-beta.10', '0.4.1', '2027.1.0', '0.3.9'].sort(compareVersions);
    expect(sorted).toEqual(['0.3.9', '0.4.0-beta.2', '0.4.0-beta.10', '0.4.0', '0.4.1', '0.10.0', '2027.1.0']);
    expect(compareVersions('0.4.0', '0.4')).toBe(0);
    expect(compareVersions('0.4.0', '0.4.0+abc')).toBe(0);
  });

  it('refuses only a known version below a known minimum', () => {
    expect(belowMinVersion('0.3.9', '0.4.0')).toBe(true);
    expect(belowMinVersion('0.4.0-rc.1', '0.4.0')).toBe(true);
    expect(belowMinVersion('0.4.0', '0.4.0')).toBe(false);
    expect(belowMinVersion('0.10.0', '0.4.0')).toBe(false);
    expect(belowMinVersion(null, '0.4.0')).toBe(false);
    expect(belowMinVersion('0.1.0', null)).toBe(false);
  });

  it('names the update command', () => {
    expect(updateRequiredMessage('alex-server', '0.3.0', '0.4.0')).toBe(
      'alex-server runs otterflo-runner 0.3.0, and this Otterflo server gives work only to 0.4.0 or later. Update it: run `sudo otterflo-runner update` there.',
    );
  });
});
