import { describe, expect, it } from "vitest";
import { errorFromApi, errorFromMedia, errorFromSpeech, NOTHING_HEARD, stoppedAtMaxNotice } from "../errors";

/* Dictation's problems in plain words: the browser's media and speech errors, and the API's answers. */

const named = (name: string) => Object.assign(new Error(name), { name });

describe("errorFromMedia", () => {
  it("says how to allow a blocked microphone, in the browser and in the apps", () => {
    const browser = errorFromMedia(named("NotAllowedError"), "browser");
    expect(browser.kind).toBe("permission_denied");
    expect(browser.message).toContain("address bar");
    expect(errorFromMedia(named("NotAllowedError"), "mac-app").message).toContain("System Settings › Privacy & Security › Microphone");
    expect(errorFromMedia(named("SecurityError"), "desktop-app").message).toContain("privacy settings");
  });

  it("says when there's no microphone, or it's busy", () => {
    expect(errorFromMedia(named("NotFoundError"), "browser")).toMatchObject({
      kind: "no_microphone",
      message: "No microphone was found. Plug one in or pick another in the menu.",
    });
    expect(errorFromMedia(named("OverconstrainedError"), "browser").kind).toBe("no_microphone");
    expect(errorFromMedia(named("NotReadableError"), "browser").kind).toBe("microphone_busy");
  });

  it("falls back to a plain failure", () => {
    expect(errorFromMedia(new Error("boom"), "browser").kind).toMatch(/failed|unavailable/);
    expect(errorFromMedia(null, "browser").kind).toMatch(/failed|unavailable/);
  });
});

describe("errorFromSpeech", () => {
  it("maps the browser's recognition errors", () => {
    expect(errorFromSpeech("aborted", "browser")).toBeNull();
    expect(errorFromSpeech("no-speech", "browser")).toBe(NOTHING_HEARD);
    expect(errorFromSpeech("not-allowed", "browser")?.kind).toBe("permission_denied");
    expect(errorFromSpeech("audio-capture", "browser")?.kind).toBe("no_microphone");
    expect(errorFromSpeech("service-not-allowed", "browser")?.kind).toBe("unavailable");
    expect(errorFromSpeech("network", "browser")?.kind).toBe("failed");
    expect(errorFromSpeech("something-new", "browser")?.kind).toBe("failed");
  });
});

describe("errorFromApi", () => {
  it("says a recording was too long", () => {
    expect(errorFromApi(413, "too_large", null)).toMatchObject({ kind: "too_large", title: "Too long" });
    expect(errorFromApi(413, null, "At most 10 minutes.").message).toBe("At most 10 minutes.");
  });

  it("says nothing was heard", () => {
    expect(errorFromApi(422, "nothing_heard", null)).toBe(NOTHING_HEARD);
    expect(errorFromApi(422, "nothing_heard", "Nothing was heard in the recording.").message).toBe("Nothing was heard in the recording.");
  });

  it("shows the API's own words for refusals", () => {
    const spent = "Marketing's budget for December is spent. An owner or admin can raise the budget.";
    expect(errorFromApi(403, "budget_spent", spent)).toEqual({ kind: "refused", title: "Dictation paused", message: spent });
    expect(errorFromApi(403, "included_spent", "Today's included AI is used up.").kind).toBe("refused");
    expect(errorFromApi(403, "email_unverified", "Verify your email address.").message).toBe("Verify your email address.");
  });

  it("says dictation is unavailable, and when Otterflo can't be reached", () => {
    expect(errorFromApi(503, "dictation_unavailable", null).kind).toBe("unavailable");
    expect(errorFromApi(0, "network_error", "Can't reach Otterflo.").message).toContain("couldn't be reached");
  });

  it("says the transcription failed, with the API's words when it has them", () => {
    expect(errorFromApi(502, "transcription_failed", "The model provider refused the recording.")).toMatchObject({
      kind: "failed",
      message: "The recording couldn't be turned into text: The model provider refused the recording.",
    });
    expect(errorFromApi(500, "server_error", null).kind).toBe("failed");
  });
});

describe("the 10-minute stop", () => {
  it("says it stopped and that the words were kept", () => {
    expect(stoppedAtMaxNotice(600).message).toBe("Dictation stops after 10 minutes. What you said up to then was transcribed.");
  });
});
