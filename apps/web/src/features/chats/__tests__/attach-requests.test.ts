import { afterEach, describe, expect, it } from "vitest";
import { requestAttach, resetAttachRequests, takesAttachRequests } from "../attach-requests";

/* "Add to chat" on a file, with no message box on screen, with one, and with two. */

afterEach(() => resetAttachRequests());

function box(inPanel: boolean) {
  const files: string[] = [];
  return { files, leave: takesAttachRequests({ inPanel, attach: (id) => files.push(id) }) };
}
/** What came on screen together has settled. */
const settled = () => Promise.resolve();

describe("a file added to the chat from elsewhere", () => {
  it("goes to the chat panel's box, whichever box came first or last", async () => {
    const home = box(false);
    const panel = box(true);
    const small = box(false);
    requestAttach("file-1");
    expect(panel.files).toEqual(["file-1"]);
    await settled();
    expect([home.files, small.files]).toEqual([[], []]);
  });

  it("goes to the only box there is", () => {
    const home = box(false);
    requestAttach("file-1");
    requestAttach("file-2");
    expect(home.files).toEqual(["file-1", "file-2"]);
  });

  it("waits while there is none, and lands once, in the panel's when both come together", async () => {
    requestAttach("file-1");
    requestAttach("file-2");
    // Home's box is drawn first; the panel's comes with it.
    const home = box(false);
    const panel = box(true);
    await settled();
    expect(panel.files).toEqual(["file-1", "file-2"]);
    expect(home.files).toEqual([]);
    expect(box(true).files).toEqual([]);
  });

  it("doesn't go to a box that left", async () => {
    const panel = box(true);
    panel.leave();
    requestAttach("file-1");
    await settled();
    expect(panel.files).toEqual([]);
    const next = box(true);
    await settled();
    expect(next.files).toEqual(["file-1"]);
  });
});
