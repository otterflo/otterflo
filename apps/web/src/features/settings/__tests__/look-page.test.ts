import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import type { Me, WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { LookPage } from "../look-page";

/** What the page's two controls do when used: there is no page to click on here. */
const used: { switch?: (checked: boolean) => void; choice?: (value: string) => void } = {};
vi.mock("@otterflo/ui/components/switch", async (original) => {
  const { Switch } = await original<typeof import("@otterflo/ui/components/switch")>();
  return {
    Switch: (props: ComponentProps<typeof Switch>) => {
      used.switch = (checked) => props.onCheckedChange?.(checked, undefined as never);
      return createElement(Switch, props);
    },
  };
});
vi.mock("@otterflo/ui/components/radio-group", async (original) => {
  const parts = await original<typeof import("@otterflo/ui/components/radio-group")>();
  return {
    ...parts,
    RadioGroup: (props: ComponentProps<typeof parts.RadioGroup>) => {
      used.choice = (value) => props.onValueChange?.(value, undefined as never);
      return createElement(parts.RadioGroup, props);
    },
  };
});

/** This device's choice, and what it comes to. */
const device = vi.hoisted(() => ({ theme: "system" as string | undefined, resolvedTheme: "light", setTheme: vi.fn() }));
vi.mock("next-themes", () => ({ useTheme: () => device }));

const ACME: WorkspaceSummary = { id: "ws-1", name: "Acme", slug: "acme", role: "member" };
const ALEX: Me = { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [ACME], activeWorkspaceId: ACME.id };

function look(me: Me = ALEX): string {
  const page = createElement(ActiveWorkspaceContext, { value: { me, workspace: ACME } }, createElement(LookPage));
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, page));
}

afterEach(() => {
  Object.assign(device, { theme: "system", resolvedTheme: "light" });
  device.setTheme.mockClear();
  vi.restoreAllMocks();
});

describe("Settings › Look, light or dark", () => {
  /** Each choice's name, and whether it is the one. */
  const choices = (html: string) => {
    const cards = html.slice(0, html.indexOf("</section>")).split(/<\w+(?=[^>]* data-slot="radio-card")/).slice(1);
    return Object.fromEntries(cards.map((card) => [card.slice(card.indexOf(">")).replace(/<[^>]*>/g, "").slice(1), /aria-checked="true"/.test(card.slice(0, card.indexOf(">")))]));
  };

  it("has three, by name, and the one this device has is chosen", () => {
    expect(choices(look())).toEqual({ Light: false, Dark: false, "Same as my computer": true });
    device.theme = "dark";
    expect(choices(look())).toEqual({ Light: false, Dark: true, "Same as my computer": false });
    // Nothing chosen yet on this device is the same as the computer.
    device.theme = undefined;
    expect(choices(look())["Same as my computer"]).toBe(true);
  });

  it("sets this device's, and saves nothing for the person", () => {
    const sent = vi.spyOn(api, "request");
    look();
    for (const value of ["dark", "light", "system"]) used.choice!(value);
    expect(device.setTheme.mock.calls).toEqual([["dark"], ["light"], ["system"]]);
    expect(sent).not.toHaveBeenCalled();
  });

  it("draws each in its own colors, whatever the page is in", () => {
    const islands = (html: string) => [...html.matchAll(/<span class="(light|dark) /g)].map((match) => match[1]);
    // Light, Dark, a half of each, then More detail's two pages as the page itself is.
    expect(islands(look())).toEqual(["light", "dark", "light", "dark", "light", "light"]);
    device.resolvedTheme = "dark";
    expect(islands(look())).toEqual(["light", "dark", "light", "dark", "dark", "dark"]);
  });
});

describe("Settings › Look, More detail", () => {
  const isOn = (html: string) => /role="switch"[^>]* aria-checked="(\w+)"/.exec(html)?.[1];

  it("is off until the person turns it on, and says what it adds", () => {
    const html = look();
    expect(html).toContain(">More detail<");
    expect(html).toContain(">Agents at work, branches, code<");
    expect(isOn(html)).toBe("false");
    expect(isOn(look({ ...ALEX, view: "simple" }))).toBe("false");
    expect(isOn(look({ ...ALEX, view: "detailed" }))).toBe("true");
  });

  it("saves it either way, and nothing with it", async () => {
    const sent = vi.spyOn(api, "request").mockReturnValue(new Promise(() => undefined));
    const turn = (me: Me, on: boolean) => {
      look(me);
      used.switch!(on);
    };
    turn(ALEX, true);
    turn({ ...ALEX, view: "detailed" }, false);
    await vi.waitFor(() =>
      expect(sent.mock.calls).toEqual([
        ["PATCH", "/v1/me/settings", { view: "detailed" }],
        ["PATCH", "/v1/me/settings", { view: "simple" }],
      ]),
    );
  });
});
