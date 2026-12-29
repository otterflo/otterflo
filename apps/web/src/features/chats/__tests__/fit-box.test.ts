import { describe, expect, it } from "vitest";
import { fitBox } from "../fit-box";

/*
 * What the message box's row gives up when it gets narrow, and in which order. A stand-in for the row:
 * it is as wide as the parts that show.
 */

const PARTS = { mode: 60, folder: 90, effort: 80 };
const ALWAYS = 200;

function row(width: number) {
  const dataset: Record<string, string> = {};
  return {
    dataset,
    clientWidth: width,
    get scrollWidth() {
      const hidden = (dataset.hide ?? "").split(" ");
      return Object.entries(PARTS).reduce((sum, [part, wide]) => (hidden.includes(part) ? sum : sum + wide), ALWAYS);
    },
  } as unknown as HTMLElement & { dataset: { hide: string } };
}
const hidden = (width: number) => {
  const element = row(width);
  fitBox(element);
  return element.dataset.hide;
};

describe("the message box's row", () => {
  it("gives up the mode's word first, then the folder's, then the effort, and nothing while all fits", () => {
    expect(hidden(430)).toBe("");
    expect(hidden(429)).toBe("mode");
    expect(hidden(369)).toBe("mode folder");
    expect(hidden(279)).toBe("mode folder effort");
    // Narrower than that, the model's name is cut: there is nothing more to give up.
    expect(hidden(150)).toBe("mode folder effort");
  });

  it("takes them back when it gets wider", () => {
    const element = row(279);
    fitBox(element);
    Object.assign(element, { clientWidth: 500 });
    fitBox(element);
    expect(element.dataset.hide).toBe("");
  });
});
