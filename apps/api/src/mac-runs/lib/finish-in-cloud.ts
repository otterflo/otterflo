// "Finish in Otterflo cloud" (W119; contracts/remote-runners.md, "When the Mac is away"): what the
// carried-on run is told, and which model it uses. Framework-free.
import type { RunModel } from '../../runs/lib/run-types.js';

/** Claude Code's models come from Anthropic only. */
export const CLAUDE_CODE_PROVIDER = 'anthropic';

/** The provider's name, for what the cloud lacks. */
const PROVIDER_NAMES: Readonly<Record<string, string>> = { anthropic: 'an Anthropic', openai: 'an OpenAI', google: 'a Google' };

/** What the cloud run is told after the Mac run's instruction. */
export function carryOnNote(macName: string, agentName = 'Claude Code'): string {
  return (
    `${agentName} started this on ${macName}, which went to sleep before it finished. ` +
    "Carry on from what is in the folder now: changes it made on that Mac after it went to sleep aren't here yet."
  );
}

/**
 * The model the cloud run uses: the workspace's default model when it is the agent's provider's
 * (Anthropic for Claude Code, OpenAI for Codex), else the first model of that provider the
 * workspace has (its own providers, or the deployment's included models). Null: none, so the
 * agent can't run in the cloud here.
 */
export function cloudModel(defaultModel: RunModel, models: readonly RunModel[], provider: string = CLAUDE_CODE_PROVIDER): RunModel | null {
  const theirs = models.filter((model) => model.provider === provider);
  if (defaultModel.provider === provider && theirs.some((model) => model.id === defaultModel.id)) {
    return { provider: defaultModel.provider, id: defaultModel.id };
  }
  const first = theirs[0];
  return first ? { provider: first.provider, id: first.id } : null;
}

export const NOT_WAITING_FOR_A_MAC = "This run isn't waiting for a Mac.";
export const ONLY_THE_PERSON_MOVES_IT = 'Only the person this run works for can finish it in Otterflo cloud.';
export const FROM_OTTERFLO_ITSELF = 'Finish a run in Otterflo cloud from Otterflo itself, signed in: not with an API key.';
export const noCloudModel = (macName: string, agentName = 'Claude Code', provider: string = CLAUDE_CODE_PROVIDER) => {
  const named = PROVIDER_NAMES[provider] ?? `a ${provider}`;
  return (
    `${agentName} needs ${named} model in Otterflo cloud, and this workspace has none, so the run keeps waiting for ${macName}. ` +
    `An owner or admin can add ${named} key under model providers.`
  );
};
export const noCloudAgent = (agentName: string, macName: string) =>
  `${agentName} can't start in Otterflo cloud right now, so the run keeps waiting for ${macName}.`;
/** An agent Otterflo cloud never runs on the person's sign-in (its Mac row's `cloud: false`: Antigravity). */
export const macOnlyAgent = (agentName: string, macName: string) => `${agentName} runs only on your Mac, so the run keeps waiting for ${macName}.`;
