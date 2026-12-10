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

  it("goes when every file the git proxy checked is inside its scope, whatever the branch's diff brought in", () => {
    // The card lists the branch's diff, which a merge of its base fills with files outside its
    // scope; the proxy checks, and sends, only the files the push's own commits change.
    expect(pushScopeRefusal(repo, { files: ['src/pricing/table.tsx'], count: 1 })).toBeNull();
    expect(pushScopeRefusal(repo, { files: ['./src/Pricing/table.tsx', 'src/pricing/copy.md'] })).toBeNull();
    // No narrower scope (not a helper, or one whose scope holds the whole repo): nothing to check.
    expect(pushScopeRefusal({ repo: 'acme/app' }, { files: ['src/app.ts'], count: 1 })).toBeNull();
    expect(pushScopeRefusal({ repo: 'acme/app', writePaths: null }, {})).toBeNull();
  });

  it('is refused for a file outside, in the words the git proxy uses for its own refusal', () => {
    expect(pushScopeRefusal(repo, { files: ['src/pricing/table.tsx', 'src/app.ts'], count: 2 })).toBe(
      "it changes files outside this helper's scope: src/app.ts (it may change only src/pricing). Say what else needs changing in your summary",
    );
    // At most five named, in order, each once.
    const many = ['lib/f.ts', 'lib/b.ts', 'lib/a.ts', 'lib/e.ts', 'lib/c.ts', 'lib/d.ts', 'lib/g.ts', 'lib/a.ts'];
    expect(pushScopeRefusal({ repo: 'acme/app', writePaths: ['src/pricing', 'docs'] }, { files: many, count: many.length })).toBe(
      "it changes files outside this helper's scope: lib/a.ts, lib/b.ts, lib/c.ts, lib/d.ts, lib/e.ts and 2 more (it may change only src/pricing, docs). Say what else needs changing in your summary",
    );
    expect(pushScopeRefusal({ repo: 'acme/app', writePaths: [] }, { files: ['src/pricing/x.ts'], count: 1 })).toBe(
      "it changes files outside this helper's scope: src/pricing/x.ts (it may change only nothing in this repo). Say what else needs changing in your summary",
    );
  });

  it("is refused, failing closed, when the proxy sent no list or listed fewer files than the push changes", () => {
    expect(pushScopeRefusal(repo, {})).toBe(
      "the files it changes weren't sent with it, so it can't be checked against this helper's scope (it may change only src/pricing). Say what else needs changing in your summary",
    );
    expect(pushScopeRefusal(repo, { files: null, count: 3 })).toBe(pushScopeRefusal(repo, {}));
    expect(pushScopeRefusal(repo, { files: ['src/pricing/a.ts'], count: 20_001 })).toBe(
      "it changes 20001 files, more than Otterflo can check against this helper's scope in one push. Push fewer changes at a time",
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
        'Subagents Claude Code started for this task:',
        '- ENG-2 Pricing table component: OpenCode on otterflo/ENG-2-pricing-table-component',
        '- ENG-3 Plan comparison copy: OpenCode on otterflo/ENG-3-plan-comparison-copy (failed)',
        '- ENG-4 Check prices: Otterflo on otterflo/ENG-4-check-prices (stopped)',
      ].join('\n'),
    );
    expect(combinedLines('Claude Code', [])).toBeNull();
  });
});
