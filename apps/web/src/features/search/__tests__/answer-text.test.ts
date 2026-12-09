import { describe, expect, it } from "vitest";
import { answerPieces, citedSources, readSummary } from "../answer-text";

describe("an answer's text", () => {
  const answer = "Launch day is **Dec 25** [1]. Jordan Carter approves it by Dec 14 [2][3], and emails go out [3, 4].";

  it("maps citation markers to sources, one chip per place", () => {
    expect(answerPieces(answer, 4)).toEqual([
      { text: "Launch day is Dec 25 " },
      { cites: [1] },
      { text: ". Jordan Carter approves it by Dec 14 " },
      { cites: [2, 3] },
      { text: ", and emails go out " },
      { cites: [3, 4] },
      { text: "." },
    ]);
    expect(citedSources(answer, 4)).toEqual([1, 2, 3, 4]);
  });

  it("shows nothing for a number with no source", () => {
    expect(answerPieces("It ships soon [7].", 2)).toEqual([{ text: "It ships soon." }]);
    expect(citedSources("It ships soon [7] [1].", 2)).toEqual([1]);
  });

  it("holds back a marker still being written while it streams", () => {
    expect(answerPieces("Launch day is Dec 25 [", 4, true)).toEqual([{ text: "Launch day is Dec 25 " }]);
    expect(answerPieces("Launch day is Dec 25 [1, ", 4, true)).toEqual([{ text: "Launch day is Dec 25 " }]);
    expect(answerPieces("Launch day is Dec 25 [1", 4, false)).toEqual([{ text: "Launch day is Dec 25 [1" }]);
  });

  it("shows a list's dashes as bullets, and leaves other dashes alone", () => {
    expect(answerPieces("Three things:\n- Launch day [1]\n* Reviews on Tuesdays [2]", 2)).toEqual([
      { text: "Three things:\n• Launch day " },
      { cites: [1] },
      { text: "\n• Reviews on Tuesdays " },
      { cites: [2] },
    ]);
    expect(answerPieces("- First\nIt ships [1] - soon, -5 off and **bold**.", 1)).toEqual([{ text: "• First\nIt ships " }, { cites: [1] }, { text: " - soon, -5 off and bold." }]);
  });

  it("says what it read", () => {
    expect(readSummary(["file", "file", "task", "file"], true)).toBe("Read 3 files and 1 task");
    expect(readSummary(["file", "chat", "person"], false)).toBe("Reading 1 file, 1 chat and 1 person");
    expect(readSummary(["task"], true)).toBe("Read 1 task");
  });
});
