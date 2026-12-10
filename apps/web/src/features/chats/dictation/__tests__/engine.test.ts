import { describe, expect, it } from "vitest";
import { readDictationInfo } from "../api";
import { canRecordAudio, pickEngine, readSpeechResults, speechRecognitionOf } from "../engine";

/* Which engine transcribes: the server, the browser's speech recognition, or none (no mic). */

describe("pickEngine", () => {
  it("uses the server whenever the workspace can transcribe there", () => {
    expect(pickEngine("server", true)).toBe("server");
    expect(pickEngine("server", false)).toBe("server");
  });

  it("never uses the server where the page can't record, falling back to the browser's recognition", () => {
    expect(pickEngine("server", true, false)).toBe("browser");
    expect(pickEngine("server", false, false)).toBeNull();
  });

  it("falls back to the browser's speech recognition, else hides the mic", () => {
    expect(pickEngine(null, true)).toBe("browser");
    expect(pickEngine(null, false)).toBeNull();
    expect(pickEngine(undefined, true)).toBe("browser");
  });
});

describe("canRecordAudio", () => {
  it("needs getUserMedia and MediaRecorder", () => {
    const getUserMedia = () => undefined;
    class Recorder {}
    expect(canRecordAudio({ navigator: { mediaDevices: { getUserMedia } }, MediaRecorder: Recorder })).toBe(true);
    expect(canRecordAudio({ navigator: { mediaDevices: { getUserMedia } } })).toBe(false);
    // Not a secure context: no mediaDevices at all.
    expect(canRecordAudio({ navigator: {}, MediaRecorder: Recorder })).toBe(false);
    expect(canRecordAudio(undefined)).toBe(false);
  });
});

describe("the browser's speech recognition", () => {
  it("is SpeechRecognition, else WebKit's prefixed one", () => {
    class Standard {}
    class Prefixed {}
    expect(speechRecognitionOf({ SpeechRecognition: Standard, webkitSpeechRecognition: Prefixed })).toBe(Standard);
    expect(speechRecognitionOf({ webkitSpeechRecognition: Prefixed })).toBe(Prefixed);
    expect(speechRecognitionOf({})).toBeNull();
    expect(speechRecognitionOf(undefined)).toBeNull();
  });

  it("reads the final words and the ones it may still change", () => {
    const result = (transcript: string, isFinal: boolean) => Object.assign([{ transcript }], { isFinal });
    expect(readSpeechResults({ resultIndex: 0, results: [result("Send the  draft", true), result(" to Dana", true), result(" Brooks by", false)] })).toEqual({
      final: "Send the draft to Dana",
      interim: "Brooks by",
    });
    expect(readSpeechResults({ resultIndex: 0, results: [] })).toEqual({ final: "", interim: "" });
  });
});

describe("GET /v1/workspaces/:id/dictation", () => {
  it("is read field by field, with the limits' defaults", () => {
    expect(readDictationInfo({ engine: "server", maxSeconds: 600, maxBytes: 25_000_000 })).toEqual({ engine: "server", maxSeconds: 600, maxBytes: 25_000_000 });
    expect(readDictationInfo({ engine: "browser" })).toEqual({ engine: null, maxSeconds: 600, maxBytes: 25_000_000 });
    expect(readDictationInfo(null)).toEqual({ engine: null, maxSeconds: 600, maxBytes: 25_000_000 });
    expect(readDictationInfo({ engine: "server", maxSeconds: -1, maxBytes: "big" })).toEqual({ engine: "server", maxSeconds: 600, maxBytes: 25_000_000 });
  });
});
