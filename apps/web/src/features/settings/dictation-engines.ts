/*
 * Settings › Models' Dictation section (contracts/product-api.md, "Dictation"): the engines that
 * transcribe the composer's microphone in this workspace, read field by field, and the words the
 * section shows for them. Framework-free.
 */

/** Speech providers a workspace adds a key for: they transcribe dictation only, never run a model. */
export type SpeechProviderKind = "elevenlabs" | "assemblyai" | "deepgram";

export const SPEECH_PROVIDER_KINDS: readonly SpeechProviderKind[] = ["elevenlabs", "assemblyai", "deepgram"];

export const SPEECH_PROVIDER_NAMES: Record<SpeechProviderKind, string> = {
  elevenlabs: "ElevenLabs",
  assemblyai: "AssemblyAI",
  deepgram: "Deepgram",
};

export const isSpeechProvider = (provider: string): provider is SpeechProviderKind => (SPEECH_PROVIDER_KINDS as readonly string[]).includes(provider);

/** Where an engine comes from: a speech provider (removed here), or a model provider (removed in Providers). */
export type EngineProvider = SpeechProviderKind | "openai" | "openai-compatible";

/** One engine the workspace has. Its key is never sent. */
export interface DictationEngine {
  /** The model or speech provider's id; the pick names it. */
  id: string;
  provider: EngineProvider;
  label: string;
  model: { provider: string; id: string };
  /** US dollars a minute of audio; null when it has no price. */
  dollarsPerMinute: number | null;
}

/** `GET /v1/workspaces/:id/dictation/engines`. */
export interface DictationEngines {
  /** In the order they transcribe when the workspace picks none: best quality per dollar first. */
  engines: DictationEngine[];
  /** The engine that goes first; null: the first of `engines`. */
  pick: string | null;
  /** What transcribes the caller's next recording; null: nothing on the server (the browser's own). */
  active: { id: string; label: string; cloud: boolean } | null;
  /** Owners and admins pick. */
  canPick: boolean;
}

const ENGINE_PROVIDERS: readonly string[] = [...SPEECH_PROVIDER_KINDS, "openai", "openai-compatible"];

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** The answer, read field by field: engines that don't read are left out; an older API answers none. */
export function readDictationEngines(value: unknown): DictationEngines {
  const raw = isRecord(value) ? value : {};
  const engines: DictationEngine[] = [];
  for (const entry of Array.isArray(raw.engines) ? raw.engines : []) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id || typeof entry.provider !== "string" || !ENGINE_PROVIDERS.includes(entry.provider)) continue;
    const model = isRecord(entry.model) && typeof entry.model.provider === "string" && typeof entry.model.id === "string" ? { provider: entry.model.provider, id: entry.model.id } : null;
    if (!model) continue;
    const price = entry.dollarsPerMinute;
    engines.push({
      id: entry.id,
      provider: entry.provider as EngineProvider,
      label: typeof entry.label === "string" && entry.label ? entry.label : model.id,
      model,
      dollarsPerMinute: typeof price === "number" && Number.isFinite(price) && price >= 0 ? price : null,
    });
  }
  const active = isRecord(raw.active) && typeof raw.active.id === "string" && typeof raw.active.label === "string" ? { id: raw.active.id, label: raw.active.label, cloud: raw.active.cloud === true } : null;
  const pick = typeof raw.pick === "string" && engines.some((engine) => engine.id === raw.pick) ? raw.pick : null;
  return { engines, pick, active, canPick: raw.canPick === true };
}

/** An engine's price a minute: "$0.0033/min" (two significant digits past the zeros), or "Price unknown". */
export function formatPerMinute(dollars: number | null): string {
  if (dollars === null) return "Price unknown";
  if (dollars === 0) return "Free";
  const digits = Math.max(2, Math.ceil(-Math.log10(dollars)) + 1);
  return `$${dollars.toFixed(Math.min(digits, 6)).replace(/(\.\d*?[1-9])0+$/, "$1")}/min`;
}

/** Display names of the models engines use. Others show their id. */
const MODEL_NAMES: Record<string, string> = {
  scribe_v3: "Scribe v3",
  "assemblyai-stt-3-7": "STT-3.7",
  "universal-2": "Universal-2",
  "gpt-transcribe": "GPT Transcribe",
  "nova-3": "Nova-3",
};

export const engineModelName = (id: string): string => MODEL_NAMES[id] ?? id;

/** An engine's name: a speech provider's name, OpenAI, or an OpenAI-compatible server's own label. */
export function engineName(engine: Pick<DictationEngine, "provider" | "label">): string {
  if (isSpeechProvider(engine.provider)) return SPEECH_PROVIDER_NAMES[engine.provider];
  return engine.provider === "openai" ? "OpenAI" : engine.label;
}

/** The engine's second line: its model, where it comes from, and its label when it isn't the provider's name. */
export function engineLine(engine: DictationEngine): string {
  const parts = [engineModelName(engine.model.id)];
  if (isSpeechProvider(engine.provider) && engine.label && engine.label !== SPEECH_PROVIDER_NAMES[engine.provider]) parts.push(engine.label);
  if (!isSpeechProvider(engine.provider)) parts.push(engine.provider === "openai" ? "The OpenAI key in Providers" : "OpenAI-compatible, in Providers");
  return parts.join(" · ");
}

/** The picker's value for "no pick". */
export const AUTOMATIC_ENGINE = "automatic";

/** The picker's choices: Automatic first, then each engine in order. */
export function engineChoices(engines: readonly DictationEngine[]): Record<string, string> {
  return {
    [AUTOMATIC_ENGINE]: "Automatic (best quality per dollar)",
    ...Object.fromEntries(engines.map((engine) => [engine.id, `${engineName(engine)} · ${engineModelName(engine.model.id)}`])),
  };
}

/** The line under the picker: what transcribes now. */
export function activeLine(active: DictationEngines["active"], engines: readonly DictationEngine[]): string {
  if (!active) return "No engine here: dictation uses the browser's own speech recognition where it has one.";
  if (active.cloud) return "Dictation uses Otterflo Cloud's dictation.";
  const engine = engines.find((one) => one.id === active.id);
  return `Dictation uses ${engine ? engineName(engine) : active.label}.`;
}
