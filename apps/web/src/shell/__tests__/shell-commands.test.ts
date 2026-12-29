import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/api/queries";
import type { CommandEntry } from "../commands";
import { accountCommands } from "../shell-commands";

const { navigate, signOut, isDesktop } = vi.hoisted(() => ({ navigate: vi.fn(), signOut: vi.fn(), isDesktop: vi.fn() }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => navigate,
}));
vi.mock("@/lib/auth/auth-client", async (original) => ({
  ...(await original<typeof import("@/lib/auth/auth-client")>()),
  authClient: { signOut },
}));
vi.mock("@/features/desktop/bridge", async (original) => ({
  ...(await original<typeof import("@/features/desktop/bridge")>()),
  isDesktop,
}));

describe("Sign out in the command palette", () => {
  let client: QueryClient;
  /** Who the app thought was signed in at each move to another page. */
  let there: unknown[];
  beforeEach(() => {
    client = new QueryClient();
    client.setQueryData(queryKeys.me, { user: { id: "u-alex", name: "Alex Morgan" } });
    there = [];
    signOut.mockReset();
    isDesktop.mockReset().mockReturnValue(false);
    navigate.mockReset().mockImplementation(() => void there.push(client.getQueryData(queryKeys.me)));
  });

  /** The rows the palette offers for what is typed. */
  function rows(typed: string): CommandEntry[] {
    let offered: CommandEntry[] = [];
    const Palette = () => {
      offered = accountCommands.useGroups(typed).flatMap((group) => group.entries);
      return null;
    };
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Palette)));
    return offered;
  }

  /**
   * Picks the row. The palette closes before it runs a row, so the component that made it is gone
   * while the server answers. A static render leaves the row the same way: nothing stays mounted.
   */
  function pick() {
    const row = rows("sign out").find((entry) => entry.id === "sign-out");
    row!.run({ altKey: false, metaKey: false, ctrlKey: false, shiftKey: false });
  }

  it("goes to the sign-in page once the server has answered, with the person already forgotten", async () => {
    let answer!: (result: unknown) => void;
    signOut.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    pick();
    await vi.waitFor(() => expect(signOut).toHaveBeenCalledOnce());
    expect(navigate).not.toHaveBeenCalled();

    answer({ data: { success: true }, error: null });
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: "/sign-in", search: {} }));
    // The sign-in page sends a person the app still knows back to their workspace.
    expect(there).toEqual([undefined]);
  });

  it("goes there when the server can't be reached too, as the workspace menu does", async () => {
    signOut.mockRejectedValue(new TypeError("Failed to fetch"));
    pick();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: "/sign-in", search: {} }));
    expect(there).toEqual([undefined]);
  });

  it("isn't there in the desktop app, whose own menu signs the account out", () => {
    isDesktop.mockReturnValue(true);
    expect(rows("sign out").map((row) => row.id)).not.toContain("sign-out");
    expect(rows("switch to").map((row) => row.id)).toContain("theme");
  });
});
