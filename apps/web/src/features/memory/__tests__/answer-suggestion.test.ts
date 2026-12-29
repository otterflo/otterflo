import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { blankPage, type BlankPage } from "@/features/chats/beside/__tests__/blank-page";
import { setMemoryClient, type MemoryClient } from "../api";
import type { MemorySuggestion } from "../types";

const said = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@otterflo/ui/components/sonner", () => ({ toast: said }));
const { useAnswerSuggestion } = await import("../suggestion-card");

const item = { id: "s-1", kind: "memory_suggestion", scope: "team", team: { id: "t-1", name: "Marketing" }, project: null, text: "Posts go out on Tuesdays." } as unknown as MemorySuggestion;

let page: BlankPage;
let answer: ReturnType<typeof useAnswerSuggestion>;
let arrived: { ok: () => void; no: (error: Error) => void };

function Card() {
  answer = useAnswerSuggestion("w-1", item);
  return null;
}

const draw = (shown: boolean, client: QueryClient) => page.draw(createElement(QueryClientProvider, { client }, shown ? createElement(Card) : null));

beforeEach(() => {
  page = blankPage();
  said.success.mockClear();
  said.error.mockClear();
  const late = () => new Promise((resolve, reject) => void (arrived = { ok: () => resolve({}), no: reject }));
  setMemoryClient({ addSuggestion: late, dismissSuggestion: late } as unknown as MemoryClient);
});
afterEach(async () => {
  setMemoryClient(null);
  // The lists settle a moment after; the page must still be there for that.
  await page.after(() => new Promise((done) => setTimeout(done, 5)));
  page.leave();
});

it("says how an answer went after its card has left the page", async () => {
  const client = new QueryClient();
  await draw(true, client);
  await page.after(() => answer.add(item.text));
  await draw(false, client);
  await page.after(() => arrived.ok());
  expect(said.success).toHaveBeenCalledWith("Added to Marketing's memory", expect.anything());
});

it("says that Not now didn't arrive, also then", async () => {
  const client = new QueryClient();
  await draw(true, client);
  await page.after(() => answer.dismiss());
  await draw(false, client);
  await page.after(() => arrived.no(new Error("You're offline")));
  expect(said.error).toHaveBeenCalledWith("Couldn't answer it", { description: "You're offline" });
});
