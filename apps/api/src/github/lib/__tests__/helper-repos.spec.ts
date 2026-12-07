import { describe, expect, it } from 'vitest';
import { combinedLines, filesOutside, pushScopeRefusal, repoWritePaths } from '../helper-repos.js';

const REPO = '/Engineering/projects/app';

describe("a helper's repo scope", () => {
  it('is its write paths inside the repo, relative to its root', () => {
    expect(repoWritePaths(['/Engineering/projects/app/src/pricing', '/Engineering/projects/app/docs/pricing.md'], REPO)).toEqual(['src/pricing', 'docs/pricing.md']);
    // Names compare without case, as workspace paths do; a path given twice counts once.
    expect(repoWritePaths(['/engineering/Projects/app/src/pricing', '/Engineering/projects/app/SRC/Pricing'], REPO)).toEqual(['src/pricing']);
  });

  it('is the whole repo when a write path is the repo folder or holds it, as the default scope does', () => {
    expect(repoWritePaths([REPO], REPO)).toBeNull();
    expect(repoWritePaths(['/Engineering'], REPO)).toBeNull();
    expect(repoWritePaths(['/Engineering/copy', '/Engineering/projects'], REPO)).toBeNull();
  });

  it('holds nothing of a repo its write paths miss: it reads the code and changes none', () => {
    expect(repoWritePaths(['/Engineering/copy'], REPO)).toEqual([]);
    // A sibling whose name starts the same is another folder.
    expect(repoWritePaths(['/Engineering/projects/app-docs'], REPO)).toEqual([]);
  });
});

describe("a helper's push", () => {
  const repo = { repo: 'acme/app', writePaths: ['src/pricing'] };

  it('names the files outside its scope', () => {
    expect(filesOutside(['src/pricing/table.tsx', './src/pricing/copy.md', '/src/app.ts', 'src/pricing-old.ts'], ['src/pricing'])).toEqual(['/src/app.ts', 'src/pricing-old.ts']);
    expect(filesOutside(['README.md'], [])).toEqual(['README.md']);
  });

  it('goes when every file is inside its scope, or the run is no helper with a narrower scope', () => {
    expect(pushScopeRefusal(repo, { repo: 'acme/app', files: ['src/pricing/table.tsx'], fileCount: 1 })).toBeNull();
    expect(pushScopeRefusal({ repo: 'acme/app' }, { repo: 'acme/app', files: ['src/app.ts'], fileCount: 1 })).toBeNull();
    expect(pushScopeRefusal({ repo: 'acme/app', writePaths: null }, { files: ['src/app.ts'] })).toBeNull();
  });

  it('is refused for a file outside, naming at most ten, with what the helper may change', () => {
    expect(pushScopeRefusal(repo, { repo: 'acme/app', files: ['src/pricing/table.tsx', 'src/app.ts'], fileCount: 2 })).toBe(
      'This helper may change only src/pricing in acme/app. Not pushed: src/app.ts. Say what else needs changing in your summary.',
    );
    const many = Array.from({ length: 12 }, (_, index) => `lib/${index}.ts`);
    expect(pushScopeRefusal(repo, { files: many, fileCount: 12 })).toBe(
      `This helper may change only src/pricing in acme/app. Not pushed: ${many.slice(0, 10).join(', ')} and 2 more. Say what else needs changing in your summary.`,
    );
    expect(pushScopeRefusal({ repo: 'acme/app', writePaths: [] }, { files: ['src/pricing/x.ts'], fileCount: 1 })).toBe(
      'This helper may change nothing in acme/app. Not pushed: src/pricing/x.ts. Say what else needs changing in your summary.',
    );
  });

  it("is refused when it changes more files than the git proxy lists, which can't be checked", () => {
    const listed = Array.from({ length: 50 }, (_, index) => `src/pricing/${index}.ts`);
    expect(pushScopeRefusal(repo, { files: listed, fileCount: 51 })).toBe(
      'This helper may change only src/pricing in acme/app. Not pushed: it changes 51 files, more than Otterflo can check in one push. Push fewer changes at a time. Say what else needs changing in your summary.',
    );
  });
});

describe("the lead's pull request", () => {
  it('lists the agents its task combined, saying which ones did not finish', () => {
    expect(
      combinedLines('Claude Code', [
        { taskId: 'ENG-2', title: 'Pricing table component', agent: 'OpenCode', state: 'finished', branch: 'otterflo/ENG-2-pricing-table-component' },
        { taskId: 'ENG-3', title: 'Plan comparison\ncopy', agent: 'OpenCode', state: 'failed', branch: 'otterflo/ENG-3-plan-comparison-copy' },
        { taskId: 'ENG-4', title: 'Check prices', agent: 'Otterflo', state: 'working', branch: 'otterflo/ENG-4-check-prices' },
      ]),
    ).toBe(
      [
        'Agents Claude Code started for this task:',
        '- ENG-2 Pricing table component: OpenCode on otterflo/ENG-2-pricing-table-component',
        '- ENG-3 Plan comparison copy: OpenCode on otterflo/ENG-3-plan-comparison-copy (failed)',
        '- ENG-4 Check prices: Otterflo on otterflo/ENG-4-check-prices (stopped)',
      ].join('\n'),
    );
    expect(combinedLines('Claude Code', [])).toBeNull();
  });
});
