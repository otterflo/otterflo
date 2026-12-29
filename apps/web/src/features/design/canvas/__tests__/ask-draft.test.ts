import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addAskImages, askDraft, changeAskDraft, hasAskDraft, MAX_IMAGES, sendAskDraft } from "../ask-draft";

const image = (name: string) => new File(["x"], name, { type: "image/png" });

describe("what is typed at a picked thing", () => {
  let made = 0;
  beforeEach(() => {
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++made}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });
  afterEach(() => {
    changeAskDraft("d1", { words: "", images: [], sending: false });
    vi.restoreAllMocks();
  });

  it("goes out with its images, and leaves the box empty", async () => {
    changeAskDraft("d1", { words: " Make it blue " });
    addAskImages("d1", [image("a.png"), image("b.png")]);
    const ask = vi.fn(async () => {});
    await sendAskDraft("d1", { upload: async (file) => `node-${file.name}`, ask });
    expect(ask).toHaveBeenCalledWith("Make it blue", ["node-a.png", "node-b.png"]);
    expect(hasAskDraft("d1")).toBe(false);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it("keeps words and images when it couldn't go, and doesn't add an image twice", async () => {
    changeAskDraft("d1", { words: "Make it blue" });
    addAskImages("d1", [image("a.png")]);
    const upload = vi.fn(async () => "node-a");
    await expect(sendAskDraft("d1", { upload, ask: () => Promise.reject(new Error("offline")) })).rejects.toThrow("offline");
    expect(askDraft("d1")).toMatchObject({ words: "Make it blue", sending: false });
    const ask = vi.fn(async () => {});
    await sendAskDraft("d1", { upload, ask });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith("Make it blue", ["node-a"]);
  });

  it("doesn't go without an image that couldn't be added", async () => {
    changeAskDraft("d1", { words: "Like this" });
    addAskImages("d1", [image("a.png")]);
    const ask = vi.fn(async () => {});
    await sendAskDraft("d1", { upload: async () => null, ask });
    expect(ask).not.toHaveBeenCalled();
    expect(askDraft("d1")).toMatchObject({ words: "Like this", sending: false });
  });

  it("goes out once for two quick presses", async () => {
    changeAskDraft("d1", { words: "Make it blue" });
    const ask = vi.fn(async () => {});
    await Promise.all([sendAskDraft("d1", { upload: async () => null, ask }), sendAskDraft("d1", { upload: async () => null, ask })]);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("holds three images at most, and one design's words stay its own", () => {
    addAskImages("d1", Array.from({ length: 5 }, (_, index) => image(`${index}.png`)));
    expect(askDraft("d1").images).toHaveLength(MAX_IMAGES);
    expect(askDraft("d2").words).toBe("");
  });
});
