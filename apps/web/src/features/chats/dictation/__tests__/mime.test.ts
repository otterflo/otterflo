import { describe, expect, it } from "vitest";
import { blobType, dictationFileName, pickMimeType } from "../mime";

/* The type dictation records in, as each browser's MediaRecorder supports it. */

const supports = (...types: string[]) => (type: string) => types.includes(type);

describe("pickMimeType", () => {
  it("takes WebM with Opus in Chrome, Edge and Firefox", () => {
    expect(pickMimeType(supports("audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"))).toBe("audio/webm;codecs=opus");
    expect(pickMimeType(supports("audio/ogg;codecs=opus"))).toBe("audio/ogg;codecs=opus");
  });

  it("takes MP4 with AAC in Safari and the Mac app's WebKit", () => {
    expect(pickMimeType(supports("audio/mp4;codecs=mp4a.40.2", "audio/mp4"))).toBe("audio/mp4;codecs=mp4a.40.2");
    expect(pickMimeType(supports("audio/mp4"))).toBe("audio/mp4");
  });

  it("takes WAV when that is all there is, else lets the browser choose", () => {
    expect(pickMimeType(supports("audio/wav"))).toBe("audio/wav");
    expect(pickMimeType(supports())).toBe("");
    expect(pickMimeType(null)).toBe("");
    expect(
      pickMimeType((type) => {
        if (type.startsWith("audio/webm")) throw new Error("can't parse");
        return type === "audio/mp4";
      }),
    ).toBe("audio/mp4");
  });
});

describe("the recording's file", () => {
  it("is named by its container, so the server knows it", () => {
    expect(dictationFileName("audio/webm;codecs=opus")).toBe("dictation.webm");
    expect(dictationFileName("audio/ogg;codecs=opus")).toBe("dictation.ogg");
    expect(dictationFileName("audio/mp4;codecs=mp4a.40.2")).toBe("dictation.mp4");
    expect(dictationFileName("video/mp4")).toBe("dictation.mp4");
    expect(dictationFileName("audio/wav")).toBe("dictation.wav");
    expect(dictationFileName("")).toBe("dictation.webm");
  });

  it("has a type without codecs", () => {
    expect(blobType("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(blobType("video/mp4")).toBe("audio/mp4");
    expect(blobType("")).toBe("audio/webm");
  });
});
