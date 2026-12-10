import { describe, expect, it } from 'vitest';
import { isAtOrInside, isRepoName, MountPathError, mountHolding, nests, parseMountPath, relativeTo } from '../mount-paths.js';

describe('where a repo can be mounted', () => {
  it('splits a path into its team folder and the path below it', () => {
    expect(parseMountPath('/Engineering/projects/acme/app')).toEqual({ teamName: 'Engineering', subpath: 'projects/acme/app', path: '/Engineering/projects/acme/app' });
    expect(parseMountPath(' Engineering//app/ ')).toEqual({ teamName: 'Engineering', subpath: 'app', path: '/Engineering/app' });
  });

  it('needs a folder below the team folder, and refuses dot names, tasks folders, .git and deep paths', () => {
    for (const bad of ['/Engineering', '/', '', '/Engineering/../x', '/Engineering/./x', '/Engineering/tasks', '/Engineering/app/.git', '/Engineering/Tasks/x']) {
      expect(() => parseMountPath(bad), bad).toThrow(MountPathError);
    }
    expect(() => parseMountPath(`/E/${Array.from({ length: 11 }, (_, i) => `f${i}`).join('/')}`)).toThrow(/at most 10/);
    expect(() => parseMountPath(`/E/${'x'.repeat(256)}`)).toThrow(/longer/);
    expect(() => parseMountPath('/E/a\u0001b')).toThrow(MountPathError);
  });

  it('never nests a repo inside another, comparing names without case', () => {
    expect(nests('/Engineering/app', '/Engineering/app/libs/ui')).toBe(true);
    expect(nests('/Engineering/App/libs', '/engineering/app')).toBe(true);
    expect(nests('/Engineering/app', '/Engineering/app')).toBe(true);
    expect(nests('/Engineering/app', '/Engineering/apps')).toBe(false);
    expect(nests('/Engineering/app', '/Design/app')).toBe(false);
  });

  it('finds the repo folder that holds a path, and paths relative to a folder', () => {
    const mounts = [{ path: '/Engineering/projects/acme/app', repo: 'acme/app' }];
    expect(mountHolding('/Engineering/projects/acme/app/src/index.ts', mounts)?.repo).toBe('acme/app');
    expect(mountHolding('/engineering/projects/ACME/app', mounts)?.repo).toBe('acme/app');
    expect(mountHolding('/Engineering/projects/acme/app-notes.md', mounts)).toBeNull();
    expect(isAtOrInside('/Engineering/x', '/')).toBe(true);
    expect(relativeTo('/Engineering/projects/acme/app', '/Engineering')).toBe('projects/acme/app');
    expect(relativeTo('/Engineering/app', '/engineering/app')).toBe('');
  });

  // The checkout's path a refusal names (repo-mounts.service.ts). Names compare as the workspace's do
  // (common/lib/name-key.ts), and some change length with their case or their form: the path is cut at
  // whole names, never at the folder's length.
  it('cuts a path inside a folder at whole names, whatever case and accents do to their length', () => {
    expect(relativeTo('/Engineering/\u212ait/src', '/Engineering/kit')).toBe('src');
    expect(relativeTo('/Engineering/kit/src', '/Engineering/\u212aIT')).toBe('src');
    expect(relativeTo('/Teams/i\u0307stanbul/app', '/Teams/\u0130stanbul')).toBe('app');
    expect(relativeTo('/Teams/\u0130stanbul/app', '/teams/i\u0307stanbul')).toBe('app');
    expect(relativeTo('/Docs/cafe\u0301/menu', '/Docs/caf\u00e9')).toBe('menu');
    expect(relativeTo('/Docs/Stra\u00dfe/app/', '/docs/STRASSE')).toBe('app');
    expect(relativeTo('/Engineering/app/', '/engineering/APP')).toBe('');
    // Not inside: no path.
    expect(relativeTo('/Engineering/kite/src', '/Engineering/kit')).toBeNull();
    expect(relativeTo('/Engineering', '/Engineering/kit')).toBeNull();
  });

  it('takes repo names as GitHub writes them', () => {
    expect(isRepoName('acme/app')).toBe(true);
    expect(isRepoName('acme-labs/app.web_2')).toBe(true);
    for (const bad of ['acme', 'acme/', '/app', 'acme/app/x', 'acme/..', 'acme/app.git', '-acme/app', 'ac me/app']) expect(isRepoName(bad), bad).toBe(false);
  });
});
