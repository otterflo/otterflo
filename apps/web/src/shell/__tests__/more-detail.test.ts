import { QueryClient, QueryClientProvider, skipToken, useQuery } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DropdownMenu } from "@otterflo/ui/components/dropdown-menu";
import { blankPage } from "@/features/chats/beside/__tests__/blank-page";
import { queryKeys } from "@/lib/api/queries";
import type { Me, WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { useView, type View } from "@/lib/theme/view";

/** The person's settings on a server answered by hand, and what the app says when a save fails. */
const settings = vi.hoisted(() => ({ saves: [] as Array<{ view: string; answer: () => void; refuse: () => void }>, said: [] as string[] }));
vi.mock("@/features/settings/me-settings", async (original) => ({
  ...(await original<typeof import("@/features/settings/me-settings")>()),
  saveMeSettings: ({ view }: { view: string }) =>
    new Promise((resolve, reject) => void settings.saves.push({ view, answer: () => resolve({ view }), refuse: () => reject(new Error("503 Service Unavailable")) })),
}));
vi.mock("@otterflo/ui/components/sonner", () => ({ toast: { error: (title: string, { description }: { description: string }) => void settings.said.push(`${title}: ${description}`) } }));

const { lastChoice, MoreDetailItem, useMoreDetail } = await import("../more-detail");

/** A server answered by hand: what each save sent, and how to finish it. */
function server() {
  const saves: Array<{ view: View; done: () => void }> = [];
  const save = (view: View) => new Promise<void>((resolve) => void saves.push({ view, done: resolve }));
  const sent = () => saves.map((each) => each.view);
  /** The save at `index` is through, and what follows from it has happened. */
  const finish = async (index: number) => {
    saves[index]!.done();
    await new Promise((resolve) => setTimeout(resolve));
  };
  return { save, sent, finish };
}

describe("flipping More detail", () => {
  it("saves a choice right away, and the next one once that is through", async () => {
    const { save, sent, finish } = server();
    const choose = lastChoice(save);
    choose("detailed");
    expect(sent()).toEqual(["detailed"]);
    choose("simple");
    expect(sent()).toEqual(["detailed"]);
    await finish(0);
    expect(sent()).toEqual(["detailed", "simple"]);
    await finish(1);
    choose("detailed");
    expect(sent()).toEqual(["detailed", "simple", "detailed"]);
  });

  it("saves once when it is flipped five times quickly and ends where the first flip put it", async () => {
    const { save, sent, finish } = server();
    const choose = lastChoice(save);
    for (const view of ["detailed", "simple", "detailed", "simple", "detailed"] as const) choose(view);
    await finish(0);
    expect(sent()).toEqual(["detailed"]);
  });

  it("skips what was flipped back meanwhile", async () => {
    const { save, sent, finish } = server();
    const choose = lastChoice(save);
    for (const view of ["detailed", "simple", "detailed", "simple"] as const) choose(view);
    await finish(0);
    await finish(1);
    expect(sent()).toEqual(["detailed", "simple"]);
  });
});

describe("where the switch stands", () => {
  const ACME: WorkspaceSummary = { id: "ws-1", name: "Acme", slug: "acme", role: "owner" };
  const ME: Me = { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [ACME], activeWorkspaceId: ACME.id, view: "simple" };

  it("moves at once, saves, and the pages follow with the server's answer; a save that failed puts it back and says so", async () => {
    const client = new QueryClient();
    client.setQueryData(queryKeys.me, ME);
    let menu: ReturnType<typeof useMoreDetail>;
    let pages: View;
    const Menu = () => {
      menu = useMoreDetail();
      pages = useView();
      return null;
    };
    // The frame, which hands every page the person as it last read them.
    const Frame = () => {
      const { data: me } = useQuery<Me>({ queryKey: queryKeys.me, queryFn: skipToken });
      return createElement(ActiveWorkspaceContext, { value: { me: me!, workspace: ACME } }, createElement(Menu));
    };
    const page = blankPage();
    await page.draw(createElement(QueryClientProvider, { client }, createElement(Frame)));
    /** The server's answer, and what the queries pass on a moment after it. */
    const answered = (answer: () => void) =>
      page.after(async () => {
        answer();
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    const now = () => ({ on: menu.on, pages, saved: settings.saves.map((each) => each.view), said: settings.said });
    expect(now()).toEqual({ on: false, pages: "simple", saved: [], said: [] });

    await answered(() => menu.flip(true));
    expect(now()).toEqual({ on: true, pages: "simple", saved: ["detailed"], said: [] });
    await answered(settings.saves[0]!.answer);
    expect(now()).toEqual({ on: true, pages: "detailed", saved: ["detailed"], said: [] });

    await answered(() => menu.flip(false));
    expect(now()).toEqual({ on: false, pages: "detailed", saved: ["detailed", "simple"], said: [] });
    await answered(settings.saves[1]!.refuse);
    expect(now()).toEqual({ on: true, pages: "detailed", saved: ["detailed", "simple"], said: ["Couldn't save the setting: 503 Service Unavailable"] });
    page.leave();
  });
});

describe("the More detail row", () => {
  const row = (on: boolean) => renderToStaticMarkup(createElement(DropdownMenu, null, createElement(MoreDetailItem, { on, flip: () => undefined })));

  it("is one switch of the menu, named, with its line, on or off", () => {
    const off = row(false);
    expect(off).toMatch(/role="menuitemcheckbox"[^>]*aria-checked="false"|aria-checked="false"[^>]*role="menuitemcheckbox"/);
    const [, name, line] = off.match(/aria-labelledby="([^"]+)" aria-describedby="([^"]+)"/)!;
    expect(off).toMatch(new RegExp(`id="${name}"[^>]*>More detail<`));
    expect(off).toMatch(new RegExp(`id="${line}"[^>]*>Agents at work, branches, code<`));
    expect(row(true)).toMatch(/aria-checked="true"/);
  });

  it("draws the switch without a second control for the keyboard or a screen reader to find", () => {
    const drawing = row(true).match(/<span aria-hidden="true" inert=""[^>]*>(.*)<\/span>/)![1]!;
    expect(drawing).toContain('data-slot="switch"');
    expect(drawing).toContain('tabindex="-1"');
  });
});
