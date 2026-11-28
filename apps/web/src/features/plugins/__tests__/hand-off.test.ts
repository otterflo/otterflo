import { describe, expect, it, vi } from "vitest";
import { readPluginApproval } from "../approval";
import { isReturnMessage, openBlankTab, sendTabTo } from "../hand-off";
import { parseApproval } from "@/features/chats/run-types";
import { EMAIL_CARD } from "./fixtures";

describe("the hand-off to the provider (W121b)", () => {
  it("opens a blank tab on the click and cuts it off from Otterflo's", () => {
    const tab = { opener: {} as unknown, closed: false, location: { href: "" } } as unknown as Window;
    const open = vi.fn(() => tab);
    expect(openBlankTab(open)).toBe(tab);
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(tab.opener).toBeNull();
    expect(openBlankTab(() => null)).toBeNull();
  });

  it("points the blank tab at the provider, or opens a new one when there is none", () => {
    const tab = { closed: false, location: { href: "" } } as unknown as Window;
    expect(sendTabTo(tab, "https://primaryapi.example/v1/connect/abc/go")).toBe(true);
    expect(tab.location.href).toBe("https://primaryapi.example/v1/connect/abc/go");
    const open = vi.fn(() => ({}) as Window);
    expect(sendTabTo(null, "https://primaryapi.example/v1/connect/abc/go", open)).toBe(true);
    expect(open).toHaveBeenCalledWith("https://primaryapi.example/v1/connect/abc/go", "_blank", "noopener");
    expect(sendTabTo({ closed: true } as Window, "https://primaryapi.example/x", () => null)).toBe(false);
  });

  it("knows the return tab's message", () => {
    expect(isReturnMessage({ type: "connect-return", flow: "flow-1", status: "connected" })).toBe(true);
    expect(isReturnMessage({ type: "other", flow: "flow-1" })).toBe(false);
    expect(isReturnMessage(null)).toBe(false);
  });
});

describe("a write card's plugin (W125)", () => {
  it("reads a card's plugin and fills in what the API left out", () => {
    const read = readPluginApproval({ ...EMAIL_CARD, notes: undefined, items: undefined, preview: { kind: "email", to: ["riley@northwind.example"], subject: "Hi" } });
    expect(read).toMatchObject({ items: 1, notes: [], preview: { kind: "email", to: ["riley@northwind.example"], cc: [], bcc: [], body: "", attachments: [] } });
    expect(readPluginApproval({ account: EMAIL_CARD.account, preview: { kind: "video" } })).toBeNull();
    expect(readPluginApproval(null)).toBeNull();
  });

  it("keeps it on an approval from the run's events, and never on a hidden card", () => {
    const approval = { id: "ap-1", runId: "r1", tool: "otterflo:run_plugin_api", title: "Send this email to 3 people?", details: "", input: {}, requestedFor: { userId: "u1", name: "Dana Brooks" }, status: "pending" };
    expect(parseApproval({ ...approval, plugin: EMAIL_CARD })?.plugin?.preview.kind).toBe("email");
    expect(parseApproval(approval)?.plugin).toBeUndefined();
    expect(parseApproval({ ...approval, hidden: true, plugin: EMAIL_CARD })?.plugin).toBeUndefined();
  });
});
