import { describe, expect, it } from 'vitest';
import { ENV_FILES, isTestRun, loadEnvFiles } from '../env-files.js';

const files = { root: 'ROOT=root\nSHARED=from-root\nEMPTY=\n', old: 'OLD=old\nSHARED=from-old\n' };
const read = (file: string) => (file in files ? files[file as keyof typeof files] : null);

describe('loadEnvFiles', () => {
  it('reads the root .env first, then the old per-app file, and never replaces a value already set', () => {
    const env: NodeJS.ProcessEnv = { ROOT: 'from-environment' };
    expect(loadEnvFiles(env, ['root', 'missing', 'old'], read)).toBe(3);
    expect(env).toEqual({ ROOT: 'from-environment', SHARED: 'from-root', EMPTY: '', OLD: 'old' });
  });

  it('skips the root file with OTTERFLO_ROOT_ENV=off, as the dev stack’s containers do, and still reads the old one', () => {
    const env: NodeJS.ProcessEnv = { OTTERFLO_ROOT_ENV: 'off' };
    expect(loadEnvFiles(env, ['root', 'old'], read)).toBe(2);
    expect(env).toEqual({ OTTERFLO_ROOT_ENV: 'off', OLD: 'old', SHARED: 'from-old' });
  });

  it('looks for the repository root’s .env, then apps/api/.env', () => {
    expect(ENV_FILES[0]).toMatch(/\/\.env$/);
    expect(ENV_FILES[0]).not.toMatch(/apps\/api\/\.env$/);
    expect(ENV_FILES[1]).toMatch(/apps\/api\/\.env$/);
  });

  it('reads nothing in a test run: Vitest’s workers, or the e2e app’s NODE_ENV=test', () => {
    expect(isTestRun({ VITEST: 'true' })).toBe(true);
    expect(isTestRun({ NODE_ENV: 'test' })).toBe(true);
    expect(isTestRun({ NODE_ENV: 'development' })).toBe(false);
    // This very run: importing the module above loaded no file.
    expect(isTestRun()).toBe(true);
  });
});
