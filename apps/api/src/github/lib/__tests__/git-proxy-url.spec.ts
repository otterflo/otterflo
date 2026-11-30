import { describe, expect, it } from 'vitest';
import { gitProxyUrl } from '../git-proxy-url.js';

const RUN = '6A1B2C3D-0000-4000-8000-000000000001';

describe('gitProxyUrl', () => {
  it("puts the run's id in a {run} hostname", () => {
    expect(gitProxyUrl('https://{run}.git.run.otterflo.com', RUN, 'acme/app')).toBe('https://6a1b2c3d-0000-4000-8000-000000000001.git.run.otterflo.com/acme/app.git');
  });

  it('keeps an address without the placeholder as it is', () => {
    expect(gitProxyUrl('https://git.otterflo.example', RUN, 'acme/app')).toBe('https://git.otterflo.example/acme/app.git');
    expect(gitProxyUrl('http://models.otterflo.internal:4311', RUN, 'acme/lib')).toBe('http://models.otterflo.internal:4311/acme/lib.git');
  });

  it('fills it wherever it is, a path included', () => {
    expect(gitProxyUrl('https://git.otterflo.example/runs/{run}/', RUN, 'acme/app')).toBe('https://git.otterflo.example/runs/6a1b2c3d-0000-4000-8000-000000000001/acme/app.git');
  });
});
