import { describe, expect, it } from 'vitest';
import { type InstructionScope, NO_INSTRUCTIONS } from '../../lib/instructions.js';
import { InstructionLayers } from '../instruction-layers.service.js';

const scope: InstructionScope = {
  workspaceId: '5e1d2c3b-4a59-4687-9a0b-1c2d3e4f5a6b',
  userId: '11111111-1111-4111-8111-111111111111',
  teams: [{ id: 't1', name: 'General' }],
};

describe('InstructionLayers', () => {
  it('has no layers until the instructions module gives it a source', async () => {
    expect(await new InstructionLayers().for(scope)).toEqual(NO_INSTRUCTIONS);
  });

  it("reads the source's layers for the scope it is asked for, and lets its failures through", async () => {
    const layers = new InstructionLayers();
    const asked: InstructionScope[] = [];
    layers.use({
      read: async (given) => {
        asked.push(given);
        return { workspace: 'Write in American English.', teams: [{ teamId: 't1', name: 'General', path: '/General/AGENTS.md', content: 'Be kind.' }], personal: null };
      },
    });
    expect((await layers.for(scope)).workspace).toBe('Write in American English.');
    expect(asked).toEqual([scope]);
    layers.use({ read: async () => Promise.reject(new Error('down')) });
    await expect(layers.for(scope)).rejects.toThrow('down');
  });
});
