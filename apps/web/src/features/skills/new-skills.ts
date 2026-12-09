/*
 * The skills New skill just made (features/skills/new-skill-page.tsx), so the tab that opens one
 * selects its title, once. A tab has no address flag of its own, so this small set carries it.
 */

const fresh = new Set<string>();

/** Remember that `skillId` was just made: its page opens with the title selected. */
export function markNewSkill(skillId: string): void {
  fresh.add(skillId);
}

/** Whether `skillId` was just made; true once, then forgotten. */
export function takeNewSkill(skillId: string): boolean {
  return fresh.delete(skillId);
}
