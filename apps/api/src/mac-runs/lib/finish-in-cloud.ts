// "Finish in Otterflo cloud" (W119; contracts/remote-runners.md, "When the Mac is away"): what the
// carried-on run is told, and which model it uses. Framework-free.
import type { RunModel } from '../../runs/lib/run-types.js';

/** Claude Code's models come from Anthropic only. */
export const CLAUDE_CODE_PROVIDER = 'anthropic';

/** What the cloud run is told after the Mac run's instruction. */
export function carryOnNote(macName: string): string {
  return (
    `Claude Code started this on ${macName}, which went to sleep before it finished. ` +
    "Carry on from what is in the folder now: changes it made on that Mac after it went to sleep aren't here yet."
  );
}

/**
 * The model the cloud run uses: the workspace's default model when it is Anthropic's, else the
 * first Anthropic model the workspace has (its own providers, or the deployment's included
 * models). Null: none, so Claude Code can't run in the cloud here.
 */
export function cloudModel(defaultModel: RunModel, models: readonly RunModel[]): RunModel | null {
  const anthropic = models.filter((model) => model.provider === CLAUDE_CODE_PROVIDER);
  if (defaultModel.provider === CLAUDE_CODE_PROVIDER && anthropic.some((model) => model.id === defaultModel.id)) {
    return { provider: defaultModel.provider, id: defaultModel.id };
  }
  const first = anthropic[0];
  return first ? { provider: first.provider, id: first.id } : null;
}

export const NOT_WAITING_FOR_A_MAC = "This run isn't waiting for a Mac.";
export const ONLY_THE_PERSON_MOVES_IT = 'Only the person this run works for can finish it in Otterflo cloud.';
export const FROM_OTTERFLO_ITSELF = 'Finish a run in Otterflo cloud from Otterflo itself, signed in: not with an API key.';
export const noCloudModel = (macName: string) =>
  `Claude Code needs an Anthropic model in Otterflo cloud, and this workspace has none, so the run keeps waiting for ${macName}. ` +
  'An owner or admin can add an Anthropic key under model providers.';
export const noCloudAgent = (agentName: string, macName: string) =>
  `${agentName} can't start in Otterflo cloud right now, so the run keeps waiting for ${macName}.`;
