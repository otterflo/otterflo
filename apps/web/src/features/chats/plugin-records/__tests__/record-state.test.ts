import { describe, expect, it } from "vitest";
import { isRecordState, RECORD_STATE_PREFIX, recordStateKey, textHash } from "../record-state";

/* Where a record block's saved state is kept: one key per workspace, chat and block. */

const scope = { workspaceId: "w1", chatId: "c1" };
const BLOCK = '{"source":{"plugin":"Mail"},"title":"Renewal terms"}';

describe("record state keys", () => {
  it("names the workspace, the chat and the block's hash", () => {
    expect(recordStateKey(scope, BLOCK)).toBe(`${RECORD_STATE_PREFIX}.w1.c1.${textHash(BLOCK)}`);
    expect(textHash(BLOCK)).toMatch(/^[0-9a-f]{8}$/);
  });

  it("is the same for the same block, whatever the spaces around it", () => {
    expect(recordStateKey(scope, `\n${BLOCK}\n`)).toBe(recordStateKey(scope, BLOCK));
  });

  it("differs for another block, another chat or another workspace", () => {
    const key = recordStateKey(scope, BLOCK);
    expect(recordStateKey(scope, BLOCK.replace("Renewal", "Renewed"))).not.toBe(key);
    expect(recordStateKey({ ...scope, chatId: "c2" }, BLOCK)).not.toBe(key);
    expect(recordStateKey({ ...scope, workspaceId: "w2" }, BLOCK)).not.toBe(key);
  });

  it("says none outside a chat", () => {
    expect(recordStateKey({ workspaceId: "w1", chatId: null }, BLOCK)).toContain(".w1.none.");
  });
});

describe("stored record state", () => {
  it.each([
    [{}, true],
    [{ file: { nodeId: "n1", path: "Private/renewal-terms.md" } }, true],
    [{ tasks: ["OPS-41", "OPS-42"] }, true],
    [{ file: { nodeId: "n1" } }, false],
    [{ tasks: [1] }, false],
    [null, false],
    [["x"], false],
    ["saved", false],
  ])("%j is valid: %s", (value, valid) => {
    expect(isRecordState(value)).toBe(valid);
  });
});
