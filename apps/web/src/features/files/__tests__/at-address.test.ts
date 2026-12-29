import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankPage, type BlankPage } from "@/features/chats/beside/__tests__/blank-page";
import { useKnown, type Known } from "../at-address";

/*
 * A page says "This page isn't here anymore" only when that is so: not while the files load, not of a
 * file that is just being made, and not after you deleted what you had open.
 */

let page: BlankPage;
let said: (Known | null)[];
let ask: { answer: () => void; asked: number };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  page = blankPage();
  said = [];
  ask = { answer: () => undefined, asked: 0 };
});

afterEach(() => {
  page.leave();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function At({ address, there }: { address: string; there: boolean | undefined }) {
  const known = useKnown(address, there, () => {
    ask.asked += 1;
    return new Promise<void>((resolve) => (ask.answer = resolve));
  });
  if (said.at(-1) !== known || said.length === 0) said.push(known);
  return createElement("p", null, String(known));
}
const at = (address: string, there: boolean | undefined) => page.draw(createElement(At, { address, there }));
const shows = () => page.body.querySelector("p")!.textContent;

describe("whether something is at an address", () => {
  it("isn't said before anybody knows", async () => {
    await at("plan", undefined);
    expect(shows()).toBe("null");
    await at("plan", true);
    expect(shows()).toBe("there");
    expect(ask.asked).toBe(0);
  });

  it("asks once more what is new before it says that nothing is there", async () => {
    await at("plan", false);
    expect(shows()).toBe("asking");
    await page.after(() => ask.answer());
    expect(shows()).toBe("missing");
    expect(ask.asked).toBe(1);
  });

  it("opens a file that an agent has only just made, before or after it said so", async () => {
    await at("plan", false);
    await at("plan", true);
    expect(shows()).toBe("there");
    await page.after(() => ask.answer());
    expect(shows()).toBe("there");
    await at("other", false);
    await page.after(() => ask.answer());
    expect(shows()).toBe("missing");
    await at("other", true);
    expect(shows()).toBe("there");
  });

  it("doesn't wait forever for the answer", async () => {
    await at("plan", false);
    await page.after(() => vi.advanceTimersByTime(3_000));
    expect(shows()).toBe("missing");
  });

  it("says nothing about what was there and is deleted while it is open", async () => {
    await at("plan", true);
    await at("plan", false);
    expect(shows()).toBe("there");
    expect(ask.asked).toBe(0);
    // Its address opened later is another matter, also from Home, whose address names nothing.
    await at("home", undefined);
    await at("plan", false);
    expect(shows()).toBe("asking");
  });

  it("forgets the address before this one at once", async () => {
    await at("gone", false);
    await page.after(() => ask.answer());
    said = [];
    await at("home", undefined);
    expect(shows()).toBe("null");
    await at("also-gone", false);
    // Nothing of the first one's answer shows on the way.
    expect(said).toEqual([null, "asking"]);
  });
});
