// Effort (contracts/model-routing.md, "Effort"): how hard a person asks the agent to work. It
// raises the model's reasoning, and on Auto the model too. Framework-free with relative imports
// only, so entity files can use it.

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export type Effort = (typeof EFFORTS)[number];

/** A run with no effort from its start, its chat, its person or its workspace. */
export const DEFAULT_EFFORT: Effort = 'medium';

/** How screens and errors name each level. */
export const EFFORT_NAMES: Record<Effort, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  ultra: 'Ultra',
};

export function isEffort(value: unknown): value is Effort {
  return typeof value === 'string' && (EFFORTS as readonly string[]).includes(value);
}

/**
 * A run's effort: the first level of `choices` (the start's, the chat's last, the person's
 * default, the workspace's default), else medium.
 */
export function resolveEffort(...choices: ReadonlyArray<string | null | undefined>): Effort {
  for (const choice of choices) if (isEffort(choice)) return choice;
  return DEFAULT_EFFORT;
}

/** SQL check for an effort column (`column IN (...)`), nullable or not. */
export function effortCheck(column: string, nullable: boolean): string {
  const list = EFFORTS.map((effort) => `'${effort}'`).join(', ');
  return nullable ? `"${column}" IS NULL OR "${column}" IN (${list})` : `"${column}" IN (${list})`;
}
