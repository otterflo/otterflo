import { describe, expect, it } from 'vitest';
import { storedAbout } from '../../../chats/lib/message-about.js';
import { AboutKindsService, type AboutPerson, type AboutReader } from '../../../chats/services/about-kinds.service.js';
import type { TeamRef } from '../../lib/instruction-types.js';
import { GuideAboutsService } from '../guide-abouts.service.js';
import type { InstructionsService } from '../instructions.service.js';

const SALES: TeamRef = { id: 't_sales', name: 'Sales', key: 'SAL', rootId: 'r_sales', isGeneral: false };
const GENERAL: TeamRef = { id: 't_general', name: 'General', key: 'GEN', rootId: 'r_general', isGeneral: true };

function guide(role: 'owner' | 'member', all: TeamRef[] = [GENERAL, SALES]) {
  const kinds = new AboutKindsService();
  new GuideAboutsService(kinds, { teams: async () => ({ role, all, mine: [GENERAL] }) } as unknown as InstructionsService);
  return kinds;
}
const alex = { actor: { userId: 'u_alex' }, workspaceId: 'w' } as AboutPerson;
const reader = (...roots: string[]) => ({ workspaceId: 'w', userId: 'u_dana', roots: { canOpen: (root: string) => roots.includes(root) } }) as AboutReader;

describe('a message about the Guide', () => {
  it('names the whole of it for every member', async () => {
    const thing = await guide('member').resolve('guide', 'workspace', alex);
    expect(thing).toMatchObject({ id: 'workspace', name: 'Guide' });
    const about = storedAbout('guide', thing!, [{ kind: 'memory', label: 'The January release is on January 12', id: 'm_7q2x' }]);
    expect(await guide('member').visible([{ about, own: false }], reader())).toEqual([true]);
    expect(about.uses.roots).toEqual([]);
  });

  it("names a team folder's part for who can open the folder, and nobody else", async () => {
    expect(await guide('member').resolve('guide', 't_sales', alex)).toBeNull();
    expect(await guide('member').resolve('guide', 't_general', alex)).toMatchObject({ name: 'Guide for General' });
    const thing = await guide('owner').resolve('guide', 't_sales', alex);
    expect(thing).toMatchObject({ id: 't_sales', name: 'Guide for Sales', uses: { roots: ['r_sales'] } });
    const about = storedAbout('guide', thing!, []);
    expect(await guide('owner').visible([{ about, own: false }], reader('r_sales'))).toEqual([true]);
    expect(await guide('owner').visible([{ about, own: true }], reader('r_general'))).toEqual([false]);
  });

  it('says nothing of a team folder that is gone, and its name of today for one that is there', async () => {
    const about = storedAbout('guide', (await guide('owner').resolve('guide', 't_sales', alex))!, []);
    expect(await guide('owner', [GENERAL]).visible([{ about, own: true }], reader('r_sales'))).toEqual([false]);
    expect(await guide('owner', [GENERAL]).tell([about], { workspaceId: 'w', userId: 'u_alex' })).toEqual([null]);
    const [told] = await guide('owner', [{ ...SALES, name: 'Sales "EU"' }]).tell([about], { workspaceId: 'w', userId: 'u_alex' });
    expect(told).toEqual({ thing: 'the part of the Guide for the team folder "Sales \\"EU\\"", what agents read when they work there (get_instructions gives its text)', roots: ['r_sales'] });
  });
});
