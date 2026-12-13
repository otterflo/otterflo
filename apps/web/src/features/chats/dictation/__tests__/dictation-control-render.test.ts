import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { dictationQuery, type DictationInfo } from "../api";
import { DictationControl, type DictationControlProps } from "../dictation-control";

/* The mic in the composer: shown with a server engine, hidden with none (no speech recognition here, in Node). */

const workspace = { id: "ws-1", name: "Acme", slug: "acme", logo: null, color: null, role: "member" as const };
const me = { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example" }, workspaces: [], activeWorkspaceId: "ws-1" } as unknown as Me;

function render(info: DictationInfo | null, props: Partial<DictationControlProps> = {}): string {
  const client = new QueryClient();
  if (info) client.setQueryData(dictationQuery("ws-1").queryKey, info);
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ActiveWorkspaceContext, { value: { me, workspace } }, createElement(DictationControl, { onText: () => undefined, ...props })),
    ),
  );
}

/** A page that can record: a microphone API and a recorder (no speech recognition). */
const recordingPage = () => vi.stubGlobal("window", { navigator: { mediaDevices: { getUserMedia: () => undefined } }, MediaRecorder: class {} });

describe("DictationControl", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the mic and its menu when the workspace transcribes on the server", () => {
    recordingPage();
    const html = render({ engine: "server", maxSeconds: 600, maxBytes: 25_000_000 });
    expect(html).toContain('aria-label="Dictate"');
    expect(html).toMatch(/aria-keyshortcuts="Shift\+(Meta|Control)\+Period"|aria-keyshortcuts="Control\+Shift\+Period"/);
    expect(html).not.toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-label="Microphone and language"');
    expect(html).toContain('data-state="idle"');
  });

  it("is off while sending is off", () => {
    recordingPage();
    const html = render({ engine: "server", maxSeconds: 600, maxBytes: 25_000_000 }, { disabled: true });
    expect(html).toMatch(/aria-label="Dictate"[^>]*disabled|disabled[^>]*aria-label="Dictate"/);
  });

  it("is hidden with no engine: no server dictation and no speech recognition in this browser", () => {
    expect(render({ engine: null, maxSeconds: 600, maxBytes: 25_000_000 })).toBe("");
    // Still asking the server, with nothing to fall back to: nothing yet.
    expect(render(null)).toBe("");
  });

  it("is hidden where the page can't record and has no speech recognition, whatever the server says", () => {
    expect(render({ engine: "server", maxSeconds: 600, maxBytes: 25_000_000 })).toBe("");
  });
});
