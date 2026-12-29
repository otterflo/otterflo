import { createElement as h, useRef, type ReactNode } from "react";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keyPage } from "@/test/key-page";
import { RunnersPage } from "../runners-page";

/* ⌘↵ adds a runner from the list. In the chat beside it, it sends the message. */

const navigate = vi.fn();
vi.mock("@tanstack/react-router", async (original) => ({ ...(await original<object>()), useNavigate: () => navigate }));
vi.mock("@/lib/api/use-workspace", () => ({ useActiveWorkspace: () => ({ workspace: { id: "acme", name: "Acme", role: "owner" } }) }));
vi.mock("../routes", () => ({ useRunnersAt: () => ({ add: () => "the new one", runner: () => ({}) }) }));
vi.mock("../api", () => ({ useRunners: () => ({ runners: [{ id: "one", name: "Studio Mac mini", serves: {} }], query: {} }) }));
vi.mock("../runner-bits", () => ({ useServedAgents: () => [], servesWords: () => [] }));
vi.mock("@otterflo/ui/components/list-row", () => ({ ListRow: () => null }));
vi.mock("../runner-screen", () => ({ RunnerScreen: ({ children }: { children: ReactNode }) => h("div", { "data-shortcut-scope": "page" }, children), ManagersOnly: () => null }));
vi.mock("@otterflo/ui/components/button", () => ({
  buttonVariants: () => "",
  Button: ({ shortcut, onClick }: { shortcut?: string; onClick?: () => void }) => {
    const here = useRef<HTMLSpanElement>(null);
    useShortcut(here, shortcut, () => onClick?.());
    return h("span", { ref: here });
  },
}));

let page: Awaited<ReturnType<typeof keyPage>>;
beforeEach(async () => {
  navigate.mockClear();
  page = await keyPage(h("div", null, h(RunnersPage), h("textarea", { id: "message" })));
});
afterEach(() => page.leave());

it("adds one with ⌘↵", async () => {
  await page.press("mod+enter");
  expect(navigate).toHaveBeenCalledExactlyOnceWith("the new one");
});

it("stays while someone types in the chat beside it", async () => {
  await page.focus("message");
  await page.press("mod+enter");
  expect(navigate).not.toHaveBeenCalled();
});
