import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACME, appAt, GLOBEX, memoryStorage } from "@/features/chats/beside/__tests__/app-at";
import { queryKeys } from "@/lib/api/queries";
import { pluginKeys } from "../api";
import { ConnectDialog, ConnectedView, type ConnectStart } from "../connect-dialog";
import { CATALOG, TEAMS } from "../discover/fixtures";
import { SLACK_ACCOUNT } from "./fixtures";

/*
 * The windows an app is connected in, as an owner (Acme) and a member (Blue Fern) get them. A window draws into
 * the page's end, which a test without a browser hasn't got, so here it is drawn where it stands.
 */

vi.mock("@otterflo/ui/components/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  return Object.fromEntries(["Dialog", "DialogContent", "DialogHeader", "DialogFooter", "DialogTitle", "DialogDescription", "DialogClose"].map((name) => [name, Pass]));
});

beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => vi.unstubAllGlobals());

const words = (html: string) => html.replace(/<[^>]*>/g, "\n").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").split(/\n+/).map((each) => each.trim()).filter(Boolean).join(" | ");
const jira = CATALOG.entries.find((entry) => entry.provider === "jira")!;

async function connecting(who: "owner" | "member", start: Partial<Extract<ConnectStart, { kind: "connect" }>> = {}) {
  const shown = await appAt(who === "owner" ? "/w/acme/plugins" : "/w/blue-fern/plugins");
  const workspace = who === "owner" ? ACME : GLOBEX;
  shown.queryClient.setQueryData(queryKeys.teams(workspace), TEAMS);
  for (const owner of ["me", "workspace"] as const) shown.queryClient.setQueryData(pluginKeys.defaultName(workspace, "jira", owner), { name: "Acme Jira", taken: false });
  return words(shown.drawn(createElement(ConnectDialog, { start: { kind: "connect", entry: jira, ...start }, onClose: () => undefined })));
}

describe("connecting an app", () => {
  it("asks an owner who signs in and which team folders use it, and says the rules in the words of every rule", async () => {
    const said = await connecting("owner");
    for (const each of ["Connect Jira", "One shared account", "Each person signs in", "Who can use it", "Marketing", "Reads: Always allow. Changes: Ask first.", "Continue to Jira"]) expect(said).toContain(each);
  });

  it("gives a member nothing to pick: it is theirs alone, and it says who connects one for the team", async () => {
    const said = await connecting("member");
    expect(said).toContain("Connect your Jira");
    expect(said).toContain("Yours alone: only agents working for you use it. An owner or admin connects one for the team.");
    expect(said).not.toContain("Whose account");
    expect(said).not.toContain("Who can use it");
  });

  it("takes a pasted key where the app has no sign-in", async () => {
    const said = await connecting("member", { entry: { ...jira, authMethods: ["api_key"] } });
    expect(said).toContain("API key");
    expect(said).toContain("The key goes to Otterflo Cloud only, never kept here.");
    expect(said).not.toContain("Continue to Jira");
  });
});

describe("an account that was just connected", () => {
  it("has its rules to change right there, each kind of action once, and who can use it", async () => {
    const shown = await appAt("/w/acme/plugins");
    shown.queryClient.setQueryData(queryKeys.teams(ACME), TEAMS);
    const html = shown.drawn(createElement(ConnectedView, { account: { ...SLACK_ACCOUNT, canManage: true }, onClose: () => undefined, onSeeAccount: () => undefined }));
    expect(words(html)).toContain(`${SLACK_ACCOUNT.name} is connected`);
    for (const ability of SLACK_ACCOUNT.abilities) expect(html).toContain(`data-rule="${ability.id}"`);
    expect(html).not.toMatch(/Needs approval|Asks first/);
  });
});
