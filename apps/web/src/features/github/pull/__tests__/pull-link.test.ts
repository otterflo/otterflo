import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatItemsChatContext } from "@/features/chats/item-cards/item-context";
import { APP_SLUG, CHAT, drawAt } from "@/features/code/__tests__/code-app";
import type { RepoMount } from "../../types";
import { WHERE } from "../fixtures";
import { mountForPull, PullTitleLink } from "../pull-link";

const mount: RepoMount = { id: WHERE.mountId, teamId: "t1", path: "/Development/api", name: "api", repo: "acme/api" };

describe("a pull request's title as a link to its page", () => {
  it("finds the repo's mount by its folder, else by owner/name", () => {
    expect(mountForPull([mount], { path: "/Development/api" })).toBe(mount);
    expect(mountForPull([mount], { repo: "Acme/API" })).toBe(mount);
    expect(mountForPull([mount], { repo: "acme/web" })).toBeNull();
    expect(mountForPull(undefined, { repo: "acme/api" })).toBeNull();
  });

  it("opens the pull request in Code, with the chat it is named in", async () => {
    const title = (over: { repo?: string; chat?: string | null } = {}) =>
      drawAt("/code/open", () =>
        createElement(ChatItemsChatContext, { value: over.chat ?? null }, createElement(PullTitleLink, { repo: over.repo ?? "acme/acme-app", number: 318, children: "Return Retry-After" })),
      );
    expect((await title()).querySelector("a")!.getAttribute("href")).toBe(`/w/acme/repos/${APP_SLUG}/pulls/318`);
    expect((await title({ chat: CHAT })).querySelector("a")!.getAttribute("href")).toBe(`/w/acme/repos/${APP_SLUG}/pulls/318?chat=${CHAT}`);
    // A repository that isn't in Files has no page here.
    const words = await title({ repo: "acme/elsewhere" });
    expect(words.querySelector("a")).toBeNull();
    expect(words.textContent).toBe("Return Retry-After");
  });

  it("keeps the title as text outside a workspace", () => {
    expect(renderToStaticMarkup(createElement(PullTitleLink, { repo: "acme/api", number: 318, children: "Return Retry-After" }))).toBe("Return Retry-After");
  });
});
