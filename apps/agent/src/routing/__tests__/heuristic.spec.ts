import { describe, expect, it } from 'vitest';
import { heuristicClass, latestUserMessage, messageImages, messageText } from '../heuristic.js';
import { ROUTE_CLASSES, type RouteClass } from '../types.js';

const ALL = [...ROUTE_CLASSES];
const classOf = (text: string, images = 0, allowed: readonly RouteClass[] = ALL) => heuristicClass({ text, images }, allowed);

describe('the heuristic', () => {
  it('sends images to vision, by block or attachment', () => {
    expect(classOf("What's wrong with this screen?", 1)).toBe('vision');
    expect(classOf('Look at this\n\nAttached: /Chat files 1/shot.png')).toBe('vision');
  });

  it('sends data files and code to analysis', () => {
    expect(classOf('Which month was best?\n\nAttached: /Finance/q4.csv')).toBe('analysis');
    expect(classOf('Why does this fail?\n```ts\nconst x: number = "a";\n```')).toBe('analysis');
    expect(classOf('Analyze the churn numbers in the spreadsheet and chart the trend by month')).toBe('analysis');
    expect(classOf('Fix the bug in the export script')).toBe('analysis');
  });

  it('sends design-tool work to design', () => {
    expect(classOf('Design a landing page hero for the spring launch with our brand palette')).toBe('design');
    expect(classOf('Make a wireframe of the settings screens')).toBe('design');
  });

  it('sends planning and weighing to reasoning', () => {
    expect(classOf('Plan the Q3 roadmap and weigh the trade-offs between the two pricing options')).toBe('reasoning');
    expect(classOf(`${'We need to decide how the teams split the work next quarter. '.repeat(40)}`)).toBe('reasoning');
  });

  it('goes by the verb a request opens with', () => {
    expect(classOf('Write an email to Sam Taylor about the new API and its data limits')).toBe('writing');
    expect(classOf('Draft a blog post announcing the redesign')).toBe('writing');
    expect(classOf('Summarize the meeting notes for Dana Brooks')).toBe('writing');
  });

  it('keeps short questions quick', () => {
    expect(classOf('Hi!')).toBe('quick');
    expect(classOf('What time is the standup tomorrow?')).toBe('quick');
    expect(classOf('Is the API down?')).toBe('quick');
  });

  it('answers writing for anything else of some length', () => {
    const story =
      'Tell me about the history of Acme and its founders, the early customers and how the company grew over the years after its first office opened in the old mill by the river.';
    expect(story.length).toBeGreaterThan(160);
    expect(classOf(story)).toBe('writing');
  });

  it('answers only classes the table has', () => {
    expect(classOf('Look at this', 1, ['quick', 'writing'])).toBe('quick');
    expect(classOf('Design a logo', 0, ['writing', 'analysis'])).toBe('writing');
    expect(classOf('Design a logo', 0, ['analysis'])).toBe('analysis');
    expect(heuristicClass({ text: 'Hi', images: 0 }, [])).toBeNull();
    expect(heuristicClass(null, ALL)).toBeNull();
  });
});

describe('reading messages', () => {
  it('reads text and image blocks of the latest message a person wrote', () => {
    expect(messageText('Plain')).toBe('Plain');
    expect(messageText([{ type: 'text', text: 'One' }, { type: 'image', data: 'x' }, { type: 'text', text: 'Two' }])).toBe('One\nTwo');
    expect(messageText(null)).toBe('');
    expect(messageImages([{ type: 'image' }, { type: 'text', text: 'a' }, { type: 'image' }])).toBe(2);
    expect(messageImages('text')).toBe(0);
    expect(
      latestUserMessage([
        { role: 'system', content: 'You are Otterflo.' },
        { role: 'user', content: 'First' },
        { role: 'assistant', content: 'Answer' },
        { role: 'user', content: [{ type: 'text', text: 'Second' }, { type: 'image' }] },
        { role: 'toolResult', content: [{ type: 'text', text: 'tool output' }] },
      ]),
    ).toEqual({ text: 'Second', images: 1 });
    expect(latestUserMessage([{ role: 'assistant', content: 'Hi' }])).toBeNull();
  });
});
