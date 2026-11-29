import { describe, expect, it } from 'vitest';
import { carryOnNote, cloudModel, macOnlyAgent, noCloudModel } from '../finish-in-cloud.js';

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
    expect(noCloudModel("Alex's Mac")).toContain('Claude Code needs an Anthropic model');
  });

  it("carries a Codex run on with an OpenAI model, in Codex's name", () => {
    expect(cloudModel(gpt, [opus, gpt], 'openai')).toEqual(gpt);
    expect(cloudModel(sonnet, [opus, gpt], 'openai')).toEqual(gpt);
    expect(cloudModel(sonnet, [opus], 'openai')).toBeNull();
    expect(carryOnNote("Alex's Mac", 'Codex')).toMatch(/^Codex started this on Alex's Mac/);
    expect(noCloudModel("Alex's Mac", 'Codex', 'openai')).toBe(
      "Codex needs an OpenAI model in Otterflo cloud, and this workspace has none, so the run keeps waiting for Alex's Mac. An owner or admin can add an OpenAI key under model providers.",
    );
  });

  it('says an agent that runs only on the Mac keeps waiting for it', () => {
    expect(macOnlyAgent('Antigravity', "Alex's Mac")).toBe("Antigravity runs only on your Mac, so the run keeps waiting for Alex's Mac.");
  });
});
