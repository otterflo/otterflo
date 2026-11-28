import { describe, expect, it } from 'vitest';
import { carryOnNote, cloudModel, noCloudModel } from '../finish-in-cloud.js';

const opus = { provider: 'anthropic', id: 'claude-opus-5-5' };
const sonnet = { provider: 'anthropic', id: 'claude-sonnet-5-5' };
const gpt = { provider: 'openai', id: 'gpt-6' };

describe('Finish in Otterflo cloud', () => {
  it("uses the workspace's default model when it is Anthropic's, else its first Anthropic model", () => {
    expect(cloudModel(sonnet, [opus, sonnet, gpt])).toEqual(sonnet);
    expect(cloudModel(gpt, [gpt, opus, sonnet])).toEqual(opus);
    // A default the workspace can't serve any more isn't picked.
    expect(cloudModel(sonnet, [opus])).toEqual(opus);
    expect(cloudModel(gpt, [gpt])).toBeNull();
    expect(cloudModel(gpt, [])).toBeNull();
  });

  it('tells the cloud run where the work started, and what may be missing', () => {
    expect(carryOnNote("Alex's Mac")).toBe(
      "Claude Code started this on Alex's Mac, which went to sleep before it finished. Carry on from what is in the folder now: changes it made on that Mac after it went to sleep aren't here yet.",
    );
    expect(noCloudModel("Alex's Mac")).toContain('keeps waiting for Alex\'s Mac');
  });
});
