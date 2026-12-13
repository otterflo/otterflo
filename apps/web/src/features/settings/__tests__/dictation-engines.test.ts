import { describe, expect, it } from "vitest";
import {
  activeLine,
  AUTOMATIC_ENGINE,
  engineChoices,
  engineLine,
  engineName,
  formatPerMinute,
  isSpeechProvider,
  readDictationEngines,
  type DictationEngine,
} from "../dictation-engines";

/* Settings › Models' Dictation section: the engines' answer read field by field, and its words. */

const ELEVENLABS: DictationEngine = { id: "p-el", provider: "elevenlabs", label: "ElevenLabs", model: { provider: "elevenlabs", id: "scribe_v3" }, dollarsPerMinute: 0.2 / 60 };
const OPENAI: DictationEngine = { id: "p-openai", provider: "openai", label: "OpenAI", model: { provider: "openai", id: "gpt-transcribe" }, dollarsPerMinute: 0.0045 };
const LOCAL: DictationEngine = { id: "p-local", provider: "openai-compatible", label: "Studio Whisper", model: { provider: "openai-compatible", id: "whisper-large-v3" }, dollarsPerMinute: null };

describe("readDictationEngines", () => {
  it("reads the engines in order, the pick and what transcribes now", () => {
    const read = readDictationEngines({ engines: [ELEVENLABS, OPENAI, LOCAL], pick: "p-openai", active: { id: "p-openai", label: "OpenAI", cloud: false }, canPick: true });
    expect(read.engines.map((engine) => engine.id)).toEqual(["p-el", "p-openai", "p-local"]);
    expect(read).toMatchObject({ pick: "p-openai", active: { id: "p-openai", cloud: false }, canPick: true });
  });

  it("leaves out engines that don't read, a pick that isn't one of them, and answers none from an older API", () => {
    const read = readDictationEngines({
      engines: [ELEVENLABS, { id: "x", provider: "someone-else", model: { provider: "x", id: "y" } }, { id: "y", provider: "deepgram" }, { ...OPENAI, dollarsPerMinute: -1 }],
      pick: "x",
      active: { id: 7 },
      canPick: "yes",
    });
    expect(read.engines.map((engine) => [engine.id, engine.dollarsPerMinute])).toEqual([["p-el", ELEVENLABS.dollarsPerMinute], ["p-openai", null]]);
    expect(read).toMatchObject({ pick: null, active: null, canPick: false });
    expect(readDictationEngines(undefined)).toEqual({ engines: [], pick: null, active: null, canPick: false });
  });
});

describe("the section's words", () => {
  it("prices a minute to two significant digits, or says it's unknown", () => {
    expect(formatPerMinute(0.2 / 60)).toBe("$0.0033/min");
    expect(formatPerMinute(0.0045)).toBe("$0.0045/min");
    expect(formatPerMinute(0.004)).toBe("$0.004/min");
    expect(formatPerMinute(0.012)).toBe("$0.012/min");
    expect(formatPerMinute(null)).toBe("Price unknown");
    expect(formatPerMinute(0)).toBe("Free");
  });

  it("names an engine by its provider, or an OpenAI-compatible server by its own label, and says where it comes from", () => {
    expect(engineName(ELEVENLABS)).toBe("ElevenLabs");
    expect(engineName(OPENAI)).toBe("OpenAI");
    expect(engineName(LOCAL)).toBe("Studio Whisper");
    expect(engineLine(ELEVENLABS)).toBe("Scribe v3");
    expect(engineLine({ ...ELEVENLABS, label: "ElevenLabs (eu.example)" })).toBe("Scribe v3 · ElevenLabs (eu.example)");
    expect(engineLine(OPENAI)).toBe("GPT Transcribe · The OpenAI key in Providers");
    expect(engineLine(LOCAL)).toBe("whisper-large-v3 · OpenAI-compatible, in Providers");
    expect(isSpeechProvider("assemblyai")).toBe(true);
    expect(isSpeechProvider("openai")).toBe(false);
  });

  it("offers Automatic first, then each engine", () => {
    expect(engineChoices([ELEVENLABS, OPENAI])).toEqual({
      [AUTOMATIC_ENGINE]: "Automatic (best quality per dollar)",
      "p-el": "ElevenLabs · Scribe v3",
      "p-openai": "OpenAI · GPT Transcribe",
    });
  });

  it("says what transcribes now, never which engine Otterflo Cloud uses", () => {
    expect(activeLine({ id: "p-el", label: "ElevenLabs", cloud: false }, [ELEVENLABS])).toBe("Dictation uses ElevenLabs.");
    expect(activeLine({ id: "cloud", label: "Otterflo Cloud", cloud: true }, [])).toBe("Dictation uses Otterflo Cloud's dictation.");
    expect(activeLine(null, [])).toBe("No engine here: dictation uses the browser's own speech recognition where it has one.");
  });
});
