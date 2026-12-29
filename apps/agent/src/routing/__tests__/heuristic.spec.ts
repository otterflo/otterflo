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

  describe('what a message is about', () => {
    const about = (line: string, text = 'Make it shorter') => classOf(`${text}\n\n${line}`);
    const ABOUT = 'Attached as what this message is about:';

    it('counts a file as attached, by its path', () => {
      expect(about(`${ABOUT} /Finance/q4.csv, pointing at the row "March" (id r3). It says: "12, 40"`)).toBe('analysis');
      expect(about(`${ABOUT} /Brand/shot.png`)).toBe('vision');
      expect(about(`${ABOUT} the task MKT-12 "Fix the form", /Marketing/Tasks/MKT-12.md`)).toBe('quick');
      expect(about('Attached as what the message "Make it \\"red\\"" is about: /Finance/q4.csv')).toBe('analysis');
      // A path whose names hold more than a plain path does is in quotes.
      expect(about(`${ABOUT} "/Finance/Q4, final \\"v2\\".csv", pointing at the row "March"`)).toBe('analysis');
      expect(about(`${ABOUT} the project "Spring", "/Brand/Spring, shot.png"`)).toBe('vision');
    });

    it('skips every other word of it: names, labels, places, quotes and what is in a card', () => {
      for (const line of [
        `${ABOUT} the routine "Analyze sales.csv" (id 5b1f)`,
        `${ABOUT} the chat "Debug export.py and compare the options" (id 5b1f)`,
        `${ABOUT} the chat "/export.py" (id 5b1f), pointing at the line "a", "/q4.csv"`,
        `${ABOUT} the routine "Never closed, shot.png q4.csv \\"`,
        `${ABOUT} /General/plan.md, pointing at the passage "Design the hero" (id shot.png) under "chart.xlsx" at "line 3 of report.sql" (version 2). It says: "Fix \\"the script\\" in a.py\\n\`\`\`\\ncode\`\`\`, see shot.png"`,
        `${ABOUT} /General/plan.md, pointing at 2 parts of it: (1) the line "a.py"; (2) the line "b\\\\" in "notes.csv" (id data.csv)`,
        `${ABOUT} the card "Save deploy.sh" (id 5b1f, waiting for an answer)\nAttached with that card: a call of write_file, its input: {"path":"/Engineering/deploy.sh","content":"\`\`\`shot.png \\"q4.csv\\""}`,
      ]) {
        expect(about(line), line).toBe('quick');
        // What the person asks still counts, and nothing more than that.
        expect(about(line, 'Write an email to Sam Taylor about this'), line).toBe('writing');
      }
    });

    it('reads a file attached by hand as before, quotes in its name included', () => {
      expect(classOf('Look at this\n\nAttached: /Chat files 1/my "shot.png"')).toBe('vision');
      expect(classOf(`Which month was best?\n\nAttached: /Finance/q4.csv\n\n${ABOUT} the routine "Shot.png" (id 5b1f)`)).toBe('analysis');
    });

    it('says nothing by what people wrote to each other before it', () => {
      const said = [
        'Attached from this chat: "Casey Reed" wrote to the others in it: "Refactor the script, then debug q4.csv"',
        'Attached from this chat: "Casey Reed" wrote to the others in it: "/Finance/q4.csv", with /Finance/q4.csv, /Brand/shot.png attached',
        'Attached from this chat: "Casey Reed" wrote to the others in it: "Look". It is about: /Finance/q4.csv, pointing at the row "March". It says: "```"',
      ].join('\n\n');
      expect(about(said)).toBe('quick');
      expect(about(said, 'Write an email to Sam Taylor about this')).toBe('writing');
      // Its own thing still counts beside them.
      expect(about(`${ABOUT} /Brand/shot.png\n\n${said}`)).toBe('vision');
    });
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
