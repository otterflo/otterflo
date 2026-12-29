import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as pictures from "../pictures";

const drawn = Object.entries(pictures).map(([name, Picture]) => ({ name, html: renderToStaticMarkup(createElement(Picture)) }));

describe("the pictures of the empty pages", () => {
  it("are eight, one for each kind of page", () => {
    expect(drawn.map(({ name }) => name).sort()).toEqual(["ChatsPicture", "CodePicture", "DesignsPicture", "HistoryPicture", "InboxPicture", "MissingPicture", "RoutinesPicture", "TasksPicture"]);
  });

  it("are drawn in colors of both modes, and nobody hears them", () => {
    for (const { name, html } of drawn) {
      expect(html, name).toMatch(/^<svg width="184" height="128" viewBox="0 0 184 128"[^>]* aria-hidden="true"/);
      expect(html, name).toContain("light-dark(");
    }
  });
});
