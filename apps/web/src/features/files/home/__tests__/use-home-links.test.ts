import { createElement, type MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Leads } from "../changed";
import type { HomeLink } from "../use-home-links";

const opener = vi.hoisted(() => ({ open: vi.fn(), href: (item: { kind: string }) => `/w/acme/${item.kind}` }));
vi.mock("@/shell/use-open-item", () => ({ useOpenItem: () => opener }));
const { useHomeLinks } = await import("../use-home-links");

const FILE: Leads = { item: { kind: "node", node: { id: "n-1", name: "plan.md" } } };

/** The link Home makes of something, and who heard that it was followed. */
function linkTo(leads: Leads): { link: HomeLink; seen: ReturnType<typeof vi.fn> } {
  const seen = vi.fn();
  let link: HomeLink | null = null;
  const Page = () => {
    link = useHomeLinks(seen)(leads);
    return null;
  };
  renderToStaticMarkup(createElement(Page));
  opener.open.mockClear();
  return { link: link!, seen };
}
const click = (patch: Partial<MouseEvent<HTMLAnchorElement>> = {}) => ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, preventDefault: vi.fn(), ...patch }) as unknown as MouseEvent<HTMLAnchorElement> & { preventDefault: ReturnType<typeof vi.fn> };

describe("a link on Home", () => {
  it("opens the thing where the app opens it, on a plain click", () => {
    const { link, seen } = linkTo(FILE);
    const event = click();
    link.onClick(event);
    expect(link.href).toBe("/w/acme/node");
    expect(event.preventDefault).toHaveBeenCalled();
    expect(opener.open).toHaveBeenCalledWith("item" in FILE ? FILE.item : null);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("is left to the browser with ⌘ or Ctrl, which opens a new tab", () => {
    for (const patch of [{ metaKey: true }, { ctrlKey: true }]) {
      const { link, seen } = linkTo(FILE);
      const event = click(patch);
      link.onClick(event);
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(opener.open).not.toHaveBeenCalled();
      expect(seen).toHaveBeenCalledTimes(1);
    }
  });

  it("goes to GitHub in a tab of its own", () => {
    const { link } = linkTo({ url: "https://github.example/acme/console/pull/214" });
    expect(link).toMatchObject({ href: "https://github.example/acme/console/pull/214", target: "_blank", rel: "noopener noreferrer" });
  });
});
