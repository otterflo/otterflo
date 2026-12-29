import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { SessionMarkerView } from "../session-marker";
import { MARKER_LABELS, pausedTooltip, startFreshCopy, startFreshFailure } from "../session-state";
import { StartFreshLabel, StartFreshPanels } from "../start-fresh";
import { session } from "./session-fixture";

/* As it renders (server-side, no browser): the header's one mark, the menu item and what the confirmation lists. */

const html = (element: ReactElement) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, element));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("the mark in the chat and task headers", () => {
  it("says that the session is on its way back, in quiet words beside a busy sign", () => {
    const resuming = html(createElement(SessionMarkerView, { session: session({ state: "resuming" }), working: true }));
    expect(text(resuming)).toBe("Resuming");
    expect(resuming).toContain('role="status"');
    expect(resuming).toContain("animate-spin");
  });

  it("is a sign alone where there is no room for words, which it says to screen readers and on hover", () => {
    const sign = html(createElement(SessionMarkerView, { session: session({ state: "resuming" }), compact: true }));
    expect(text(sign)).toBe("");
    expect(sign).toContain('aria-label="Resuming: Picking up where it left off."');
    expect(sign).toContain('tabindex="0"');
  });

  it("shows nothing while it rests, or without one", () => {
    for (const compact of [false, true]) {
      for (const state of ["ready", "paused", "gone"] as const) {
        expect(html(createElement(SessionMarkerView, { session: session({ state }), compact }))).toBe("");
      }
      expect(html(createElement(SessionMarkerView, { session: null, compact }))).toBe("");
    }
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
    expect(panels.match(/<ul aria-labelledby=/g)).toHaveLength(2);
  });
});

describe("the screens never say sandbox", () => {
  it("not in the mark, the tooltip, the menu, the confirmation or a refusal", () => {
    const shown = [
      ...(["ready", "paused", "resuming"] as const).flatMap((state) => [
        MARKER_LABELS[state],
        // Its name for screen readers too, which `text` leaves out.
        ...[false, true].map((compact) => html(createElement(SessionMarkerView, { session: session({ state }), compact }))),
      ]),
      JSON.stringify(pausedTooltip(session({ state: "paused" }))),
      ...(["chat", "task"] as const).flatMap((kind) => [
        html(createElement(StartFreshLabel, { kind })),
        html(createElement(StartFreshPanels, { kind })),
        JSON.stringify(startFreshCopy(kind)),
      ]),
      JSON.stringify(startFreshFailure(new ApiError("api", 409, "conflict", "The sandbox is busy."))),
      JSON.stringify(startFreshFailure(new ApiError("api", 500, "server_error", "Sandbox gone."))),
    ];
    for (const markup of shown) expect(markup.toLowerCase()).not.toContain("sandbox");
  });
});
