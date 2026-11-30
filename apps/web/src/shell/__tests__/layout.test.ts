import { describe, expect, it } from "vitest";
import { DEFAULT_LAYOUT, toggleChat, toggleFile, type Layout } from "@/features/files/workbench";

describe("the chat and file buttons", () => {
  it("hide the chat to show the file alone, and show it again", () => {
    const fileOnly = toggleChat(DEFAULT_LAYOUT);
    expect(fileOnly).toMatchObject({ maximized: true, fileHidden: false });
    expect(toggleChat(fileOnly)).toMatchObject({ maximized: false });
  });

  it("hide the file to show the chat alone, and show it again", () => {
    const chatOnly = toggleFile(DEFAULT_LAYOUT);
    expect(chatOnly).toMatchObject({ fileHidden: true, maximized: false });
    expect(toggleFile(chatOnly)).toMatchObject({ fileHidden: false });
  });

  it("never hide both: hiding one while the other is hidden swaps which shows", () => {
    const chatOnly: Layout = { swapped: false, maximized: false, fileHidden: true };
    expect(toggleChat(chatOnly)).toMatchObject({ maximized: true, fileHidden: false });
    const fileOnly: Layout = { swapped: true, maximized: true, fileHidden: false };
    expect(toggleFile(fileOnly)).toMatchObject({ fileHidden: true, maximized: false, swapped: true });
  });
});
