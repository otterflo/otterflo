import { describe, expect, it } from "vitest";
import { hasLabels, levelOf, microphonesOf, smoothLevel } from "../level";
import { languageLabel, recognitionLanguage } from "../languages";
import { DEFAULT_DICTATION_SETTINGS, readDictationSettings } from "../settings";

/* What dictation keeps on this device, the microphones as the menu lists them, and the meter's level. */

describe("readDictationSettings", () => {
  it("keeps a picked microphone and language", () => {
    expect(readDictationSettings({ deviceId: "a1b2", language: "pt-BR" })).toEqual({ deviceId: "a1b2", language: "pt-BR" });
    expect(readDictationSettings({ deviceId: null, language: "auto" })).toEqual(DEFAULT_DICTATION_SETTINGS);
  });

  it("falls back field by field on anything it can't read", () => {
    expect(readDictationSettings(null)).toEqual(DEFAULT_DICTATION_SETTINGS);
    expect(readDictationSettings("en")).toEqual(DEFAULT_DICTATION_SETTINGS);
    expect(readDictationSettings({ deviceId: 4, language: "English!" })).toEqual(DEFAULT_DICTATION_SETTINGS);
    expect(readDictationSettings({ deviceId: "default", language: "es" })).toEqual({ deviceId: null, language: "es" });
    expect(readDictationSettings({ deviceId: "", language: "ja" })).toEqual({ deviceId: null, language: "ja" });
  });
});

describe("languages", () => {
  it("names the pick, and gives recognition the browser's language on Auto", () => {
    expect(languageLabel("auto")).toBe("Auto");
    expect(languageLabel("es")).toBe("Spanish");
    expect(languageLabel("pt-BR")).toBe("pt-BR");
    expect(recognitionLanguage("auto", "en-GB")).toBe("en-GB");
    expect(recognitionLanguage("auto", undefined)).toBe("en-US");
    expect(recognitionLanguage("fr", "en-US")).toBe("fr");
  });
});

describe("microphonesOf", () => {
  const device = (deviceId: string, label: string, kind: MediaDeviceKind = "audioinput") => ({ deviceId, label, kind });

  it("lists the inputs, without Chrome's default and communications aliases", () => {
    expect(
      microphonesOf([
        device("default", "Default - MacBook Pro Microphone"),
        device("communications", "Communications - Headset"),
        device("mbp", "MacBook Pro Microphone"),
        device("c920", "HD Pro Webcam C920"),
        device("spk", "MacBook Pro Speakers", "audiooutput"),
        device("cam", "FaceTime HD Camera", "videoinput"),
      ]),
    ).toEqual([
      { deviceId: "mbp", label: "MacBook Pro Microphone" },
      { deviceId: "c920", label: "HD Pro Webcam C920" },
    ]);
  });

  it("numbers them while the browser hides their names", () => {
    const hidden = [device("x1", ""), device("x2", "")];
    expect(microphonesOf(hidden)).toEqual([
      { deviceId: "x1", label: "Microphone 1" },
      { deviceId: "x2", label: "Microphone 2" },
    ]);
    expect(hasLabels(hidden)).toBe(false);
    expect(hasLabels([device("x1", "USB Microphone")])).toBe(true);
    // Before permission some browsers give one input with no id at all: the default, listed apart.
    expect(microphonesOf([device("", "")])).toEqual([]);
  });
});

describe("the meter's level", () => {
  it("is 0 in silence and rises with the signal", () => {
    expect(levelOf(new Uint8Array(512).fill(128))).toBe(0);
    expect(levelOf([])).toBe(0);
    const quiet = levelOf(Array.from({ length: 512 }, (_, i) => 128 + (i % 2 ? 3 : -3)));
    const loud = levelOf(Array.from({ length: 512 }, (_, i) => 128 + (i % 2 ? 60 : -60)));
    expect(quiet).toBeGreaterThan(0);
    expect(loud).toBeGreaterThan(quiet);
    expect(levelOf(Array.from({ length: 512 }, (_, i) => (i % 2 ? 255 : 0)))).toBe(1);
  });

  it("rises at once and falls slowly", () => {
    expect(smoothLevel(0.2, 0.8)).toBe(0.8);
    expect(smoothLevel(0.8, 0)).toBeCloseTo(0.68);
  });
});
