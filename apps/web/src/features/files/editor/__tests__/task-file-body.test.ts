import { describe, expect, it } from "vitest";
import { splitTaskText } from "@/features/tasks/task-text";
import { descriptionReview } from "../task-file-body";
import type { AgentReview } from "../use-review";

const FILE = "---\nid: MKT-12\nstatus: todo\n---\n\nLine one\nLine two\n";

describe("an agent's changes on a task file's description", () => {
  it("move from the file's lines to the description's, leaving out the front matter", () => {
    const review = {
      changes: {} as AgentReview["changes"],
      hunks: [
        { start: 3, lines: 1, added: 1, removed: 1 },
        { start: 7, lines: 1, added: 1, removed: 0 },
      ],
      sheet: null,
      count: 2,
      mine: true,
    } satisfies AgentReview;
    // Four lines of front matter and one blank line before the description.
    expect(descriptionReview(review, splitTaskText(FILE))?.hunks).toEqual([{ start: 2, lines: 1, added: 1, removed: 0 }]);
    expect(descriptionReview(null, splitTaskText(FILE))).toBeNull();
  });
});
