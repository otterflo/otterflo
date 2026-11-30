import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { SessionMarkerView } from "../session-marker";
import { pausedTooltip, startFreshCopy, startFreshFailure } from "../session-state";
import { StartFreshLabel, StartFreshPanels } from "../start-fresh";
import { session } from "./session-fixture";

/* W118 as it renders (server-side, no browser): the marker's three states, the menu item and the confirmation's columns. */

const html = (element: ReactElement) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, element));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("the marker in the chat and task headers", () => {
  it("is a green dot for Ready", () => {
    const ready = html(createElement(SessionMarkerView, { session: session({ state: "ready" }) }));
    expect(text(ready)).toBe("Ready");
    expect(ready).toContain("bg-success");
  });

  it("is a hollow ring for Paused, which says when on hover", () => {
    const paused = html(createElement(SessionMarkerView, { session: session({ state: "paused" }) }));
    expect(text(paused)).toBe("Paused");
    expect(paused).toContain("border-border-focus");
    expect(paused).toContain("aria-label=\"Paused since");
    expect(paused).toContain("Your next message picks up right here");
  });

  it("is an indigo spinner for Resuming", () => {
    const resuming = html(createElement(SessionMarkerView, { session: session({ state: "resuming" }) }));
    expect(text(resuming)).toBe("Resuming");
    expect(resuming).toContain("text-primary");
    expect(resuming).toContain("animate-spin");
  });

  it("shows nothing without a live session", () => {
    expect(html(createElement(SessionMarkerView, { session: null }))).toBe("");
    expect(html(createElement(SessionMarkerView, { session: session({ state: "gone" }) }))).toBe("");
  });
});

describe("Start fresh", () => {
  it("is a menu item with its second line", () => {
    expect(text(html(createElement(StartFreshLabel, { kind: "chat" })))).toBe("Start fresh Keeps the chat, clears the agent’s desk");
  });

  it("lists what stays and what is cleared, each with its icon", () => {
    const panels = html(createElement(StartFreshPanels, { kind: "chat" }));
    expect(text(panels)).toBe("Stays This chat Saved files Branch and commits Cleared Installed tools Unsaved scratch work Open programs");
    expect(panels.match(/<svg/g)).toHaveLength(6);
    expect(panels).toContain("bg-[#F0FDF4]");
    expect(panels).toContain("bg-muted");
  });
});

describe("the screens never say sandbox", () => {
  it("not in the marker, the tooltip, the menu, the confirmation or a refusal", () => {
    const shown = [
      ...(["ready", "paused", "resuming"] as const).map((state) => html(createElement(SessionMarkerView, { session: session({ state }) }))),
      JSON.stringify(pausedTooltip(session({ state: "paused" }))),
      ...(["chat", "task"] as const).flatMap((kind) => [
        html(createElement(StartFreshLabel, { kind })),
        html(createElement(StartFreshPanels, { kind })),
        JSON.stringify(startFreshCopy(kind)),
      ]),
      JSON.stringify(startFreshFailure(new ApiError("api", 409, "conflict", "The sandbox is busy."))),
      JSON.stringify(startFreshFailure(new ApiError("api", 500, "server_error", "Sandbox gone."))),
    ];
    for (const markup of shown) expect(text(markup).toLowerCase()).not.toContain("sandbox");
  });
});
