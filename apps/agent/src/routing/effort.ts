// What a run's effort means inside the agent (contracts/model-routing.md, "Effort"): the Pi
// thinking level a fixed model runs at, and the extra system prompt line of an Ultra run.
import type { Effort, ThinkingLevel } from './types.js';

/** How the person picked it, for logs and lines the agent writes. */
export const EFFORT_NAMES: Record<Effort, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  ultra: 'Ultra',
};

/**
 * The Pi thinking level for a run on one fixed model. Pi clamps it to what the model takes
 * (contracts/model-routing.md, "Effort on each model family"): a Gemini model has no `xhigh` or
 * `max`, so it runs at `high`. Ultra is the model's maximum.
 */
export function thinkingFor(effort: Effort): ThinkingLevel {
  return effort === 'ultra' ? 'max' : effort;
}

/** Ultra's extra line: the run checks its own result before it answers. */
export const ULTRA_CHECK_LINE =
  'This run is on Ultra effort: before you answer, check your result. Reread the request, verify each claim and change against the files, tools and sources you used, and fix what you find before you reply.';

/** The lines an effort adds to the system prompt, after the agent's own: one for Ultra, none otherwise. */
export function effortPromptLines(effort: Effort): string[] {
  return effort === 'ultra' ? [ULTRA_CHECK_LINE] : [];
}
