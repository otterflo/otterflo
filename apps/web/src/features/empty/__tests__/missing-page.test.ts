import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CommandPaletteContext } from "@/shell/command-palette-state";
import { missingName } from "../missing-name";
import { MissingPage } from "../missing-page";

const ID = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const HEX = ID.replaceAll("-", "");

describe("the name of a page that isn't there", () => {
  it("is the last part of its address, and never a folder before it", () => {
    expect(missingName("/w/acme/nope")).toBe("nope");
    expect(missingName("/w/acme/layoffs/2027/january-plan")).toBe("january-plan");
    expect(missingName("/w/acme/january-plan/?view=raw#top")).toBe("january-plan");
    expect(missingName("/w/acme/t/DEV-12/fix-the-login")).toBe("fix-the-login");
  });

  it("leaves out the id, and is nothing when there is only an id", () => {
    expect(missingName(`/w/acme/f/january-plan-${HEX}`)).toBe("january-plan");
    // Letters before the id that could be part of one.
    expect(missingName(`/w/acme/f/cafe-${HEX}`)).toBe("cafe");
    expect(missingName(`/w/acme/f/${HEX}`)).toBeUndefined();
    expect(missingName(`/w/acme/f/${ID}`)).toBeUndefined();
    expect(missingName("/")).toBeUndefined();
    expect(missingName("")).toBeUndefined();
  });

  it("reads any address as text", () => {
    expect(missingName("/w/acme/%D8%AE%D8%B7%D8%A9")).toBe("خطة");
    expect(missingName("/w/acme/two%0Alines%20%20here")).toBe("two lines here");
    expect(missingName("/w/acme/100%")).toBe("100%");
    expect(missingName(`/w/acme/${"🦦".repeat(200)}`)).toBe(`${"🦦".repeat(79)}…`);
    expect(Array.from(missingName(`/w/acme/${"long ".repeat(40)}`)!).length).toBeLessThanOrEqual(80);
  });
});

describe("a page that isn't there", () => {
  const palette = { open: vi.fn(), close: vi.fn() };
  const draw = (page: ReactElement, inWorkspace = true) =>
    renderToStaticMarkup(inWorkspace ? createElement(CommandPaletteContext, { value: palette }, page) : page);

  it("says the same for what was deleted, what someone may not open and what never was", () => {
    const said = ["january-plan", "layoffs", "nope"].map((name) => draw(createElement(MissingPage, { name })));
    expect(new Set(said).size).toBe(1);
    expect(said[0]).toContain("This page isn’t here anymore</h1>");
    expect(said[0]).toContain("It was deleted, or moved somewhere you can’t open.");
    expect(said[0]).toContain("Search for it");
  });

  it("has no search where there is none, and room for another way on", () => {
    expect(draw(createElement(MissingPage, {}), false)).not.toContain("<button");
    const html = draw(createElement(MissingPage, { action: createElement("a", { href: "/workspaces" }, "Go to your workspaces") }), false);
    expect(html).toContain("Go to your workspaces");
    expect(draw(createElement(MissingPage, { action: createElement("a", { href: "/" }, "Go home") }))).not.toContain("Search for it");
  });
});
