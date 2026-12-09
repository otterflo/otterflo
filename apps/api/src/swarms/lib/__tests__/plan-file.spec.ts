import { describe, expect, it } from 'vitest';
import { isPlanPath, mayBePlanPath, planFileName, planPathOf, UNTITLED_PLAN } from '../plan-file.js';

const CHAT = '4c1f0a2e-6b1d-4f3a-9e2b-7c8d9e0f1a2b';
const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

describe('a standing lead\'s plan file (contracts/agent-swarms.md, "A lead that stays")', () => {
  it("is in its person's own files (Private), named after the chat and kept apart by the chat's id", () => {
    expect(planPathOf('Spring launch', CHAT)).toBe(`/Private/plans/Spring launch (${CHAT}).md`);
    expect(planPathOf(null, CHAT)).toBe(`/Private/plans/${UNTITLED_PLAN} (${CHAT}).md`);
    expect(planPathOf('   ', CHAT)).toBe(`/Private/plans/Untitled chat (${CHAT}).md`);
  });

  it('gives two chats with the same title, and two untitled chats, a file each', () => {
    expect(planPathOf('Spring launch', CHAT)).not.toBe(planPathOf('Spring launch', OTHER));
    expect(planPathOf(null, CHAT)).not.toBe(planPathOf(null, OTHER));
    // Another chat's file is never this chat's, whatever its title says.
    expect(isPlanPath(planPathOf('Spring launch', OTHER), planPathOf('Spring launch', CHAT))).toBe(false);
    expect(isPlanPath(planPathOf(`Spring launch (${OTHER})`, CHAT), planPathOf('Spring launch', OTHER))).toBe(false);
  });

  it("keeps what a file name can't hold out of the name, and the name within storage's 255 bytes", () => {
    expect(planFileName('Q3 / Q4 plan', CHAT)).toBe(`Q3 Q4 plan (${CHAT}).md`);
    expect(planFileName('..hidden', CHAT)).toBe(`hidden (${CHAT}).md`);
    expect(planFileName('Line\none', CHAT)).toBe(`Line one (${CHAT}).md`);
    expect(planFileName('x'.repeat(300), CHAT)).toBe(`${'x'.repeat(120)} (${CHAT}).md`);
    // Characters of several bytes are kept whole, and the name stays short enough for storage.
    const wide = planFileName('計画'.repeat(100), CHAT);
    expect(Buffer.byteLength(wide, 'utf8')).toBeLessThanOrEqual(255);
    expect(wide.endsWith(` (${CHAT}).md`)).toBe(true);
    expect(wide).not.toContain('\uFFFD');
  });

  it('matches the plan file regardless of case and doubled slashes', () => {
    const plan = planPathOf('Spring launch', CHAT);
    expect(isPlanPath(`/my files/plans/spring launch (${CHAT.toUpperCase()}).md`, plan)).toBe(true);
    expect(isPlanPath(`My files//plans/Spring launch (${CHAT}).md`, plan)).toBe(true);
    expect(isPlanPath(`${plan}.bak`, plan)).toBe(false);
    expect(isPlanPath('/My files/plans/Spring launch.md', plan)).toBe(false);
    expect(isPlanPath(`/General/plans/Spring launch (${CHAT}).md`, plan)).toBe(false);
  });

  it('is in Private, and still found by the folder\'s old name', () => {
    const plan = planPathOf('Spring launch', CHAT);
    expect(plan).toBe(`/Private/plans/Spring launch (${CHAT}).md`);
    expect(isPlanPath(`/My files/plans/Spring launch (${CHAT}).md`, plan)).toBe(true);
    expect(mayBePlanPath(`/My files/plans/x.md`)).toBe(true);
    expect(mayBePlanPath(`/private//plans/x.md`)).toBe(true);
    expect(mayBePlanPath(`/General/plans/x.md`)).toBe(false);
  });
});
