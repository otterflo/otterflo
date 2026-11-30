// The Otterflo Cloud models row (W133) as `GET …/model-providers` answers it, for the tests.
import type { ModelProvider } from "../api";

export const CLOUD_ROW: ModelProvider = {
  id: "cloud",
  provider: "anthropic",
  label: "Otterflo Cloud",
  baseUrl: null,
  models: ["claude-opus-5-5", "claude-haiku-5-5", "gpt-5.2"],
  isDefault: true,
  hasKey: true,
  addedBy: null,
  createdAt: null,
  included: true,
  cloud: {
    models: [
      { id: "claude-opus-5-5", provider: "anthropic", name: "Claude Opus 5.5", fast: false, default: true },
      { id: "claude-haiku-5-5", provider: "anthropic", name: "Claude Haiku 5.5", fast: true, default: false },
      { id: "gpt-5.2", provider: "openai", name: "GPT-5.2", fast: false, default: false },
    ],
    fastModel: "claude-haiku-5-5",
    state: "ok",
    allowance: { used: 31_000_000, limit: 50_000_000 },
  },
};
