import { describe, expect, it } from 'vitest';
import { answerParts, citationsOf, cleanAnswer, linkCitations, withoutMarkers } from '../citations.js';

describe('citations in an answer', () => {
  const answer = 'Launch day is Dec 25 [1]. Jordan Carter approves the announcement by Dec 14 [2][3], and the emails go out by Dec 18 [3, 4].';

  it('maps markers to sources, one place per run of markers', () => {
    expect(answerParts(answer, 4)).toEqual([
      { text: 'Launch day is Dec 25 ' },
      { cites: [1] },
      { text: '. Jordan Carter approves the announcement by Dec 14 ' },
      { cites: [2, 3] },
      { text: ', and the emails go out by Dec 18 ' },
      { cites: [3, 4] },
      { text: '.' },
    ]);
    expect(citationsOf(answer, 4)).toEqual([1, 2, 3, 4]);
  });

  it('drops numbers with no source, and markers left empty', () => {
    expect(citationsOf(answer, 2)).toEqual([1, 2]);
    expect(cleanAnswer('It ships Dec 25 [7]. It was approved [1, 9].', 2)).toBe('It ships Dec 25. It was approved [1].');
    expect(answerParts('Nothing [0] here [12a].', 3)).toEqual([{ text: 'Nothing ' }, { text: ' here [12a].' }]);
  });

  it('writes the answer for a chat with links to its sources', () => {
    const sources = [
      { n: 1, title: 'Launch plan', url: 'http://app.example/w/acme/files/launch-plan-1' },
      { n: 2, title: 'FERN-2 [draft]', url: 'http://app.example/w/acme/tasks/FERN-2' },
      { n: 3, title: 'Jordan Carter', url: null },
      { n: 4, title: 'Launch emails', url: 'http://app.example/w/acme/tasks/FERN-6' },
    ];
    expect(linkCitations(answer, sources)).toBe(
      'Launch day is Dec 25 [Launch plan](http://app.example/w/acme/files/launch-plan-1). Jordan Carter approves the announcement by Dec 14 ' +
        '[FERN-2 \\[draft\\]](http://app.example/w/acme/tasks/FERN-2), and the emails go out by Dec 18 [Launch emails](http://app.example/w/acme/tasks/FERN-6).',
    );
    expect(linkCitations('Only a person said so [3].', sources)).toBe('Only a person said so.');
  });

  it('reads an earlier answer without its numbers, for a follow-up', () => {
    expect(withoutMarkers(answer)).toBe('Launch day is Dec 25. Jordan Carter approves the announcement by Dec 14, and the emails go out by Dec 18.');
  });
});
