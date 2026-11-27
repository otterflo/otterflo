import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { ApiError } from "@/lib/http/errors";
import type { Budget } from "../api";
import { ChatBudgetNote, noteBudgetRefusal } from "../ask";
import { budgetAllowsRuns, budgetNotes, budgetNoteText, createBudgetNotes, type BudgetNote } from "../budget-notes";
import { currentMonth } from "../money";

/*
 * The note a chat keeps above its composer after a monthly budget refused its run (W44): set from
 * the refusal, its words, and when it goes (asked, dismissed, or the budget allows runs again).
 */

const marketing = { id: "b-1", scope: "team", name: "Marketing", teamId: "t-1", userId: null } as const;
const refusal = { budget: marketing, month: "2026-11", limitCents: 60_000, spentCents: 60_000, heldCents: 0, message: "Marketing's budget is spent." };
const input = { chat: { chatId: "chat-1", content: "Rebuild the pricing page", agent: { id: "codex" } } };
const note: BudgetNote = { refusal: { ...refusal }, input };

const budget = (change: Partial<Budget> = {}): Budget => ({
  id: "b-1",
  scope: "team",
  team: { id: "t-1", name: "Marketing" },
  person: null,
  name: "Marketing",
  limitCents: 60_000,
  raisedCents: 0,
  month: "2026-11",
  spentCents: 60_000,
  heldCents: 0,
  percent: 100,
  updatedAt: null,
  updatedBy: null,
  ...change,
});

const november = new Date("2026-11-23T10:00:00.000Z");

describe("the budget note above a chat's composer (W44)", () => {
  it("is kept per chat from a budget_spent refusal, and from nothing else", () => {
    const { message, ...details } = refusal;
    const body = { error: { code: "budget_spent", message, ...details, requestable: true } };
    const workspaceId = "ws-notes-1";
    expect(noteBudgetRefusal(new ApiError("api", 403, "budget_spent", refusal.message, body), { workspaceId, input })).toBe(true);
    expect(budgetNotes(workspaceId).get("chat-1")).toMatchObject({ refusal: { budget: { id: "b-1" }, month: "2026-11" }, input });
    expect(budgetNotes(workspaceId).get("chat-2")).toBeNull();
    // Another error leaves it to the caller's toast.
    expect(noteBudgetRefusal(new ApiError("api", 409, "conflict", "A run is going"), { workspaceId, input: { chat: { chatId: "chat-2", content: "x" } } })).toBe(false);
    expect(budgetNotes(workspaceId).get("chat-2")).toBeNull();
  });

  it("goes when dismissed, and tells listeners", () => {
    const notes = createBudgetNotes();
    let heard = 0;
    notes.subscribe(() => heard++);
    notes.set("chat-1", note);
    expect(notes.get("chat-1")).toBe(note);
    notes.clear("chat-1");
    notes.clear("chat-1");
    expect(notes.get("chat-1")).toBeNull();
    expect(heard).toBe(2);
  });

  it("says the budget is spent until it resets, and that writing still works", () => {
    expect(budgetNoteText(note)).toBe("Marketing's budget is spent until Dec 1. You can still write here; a new agent run needs an owner or admin's OK.");
  });

  it("stays while the budget is spent, and goes once it allows runs again", () => {
    expect(budgetAllowsRuns(note, undefined, november)).toBe(false);
    expect(budgetAllowsRuns(note, [budget()], november)).toBe(false);
    // Raised for the month, spending below the limit, a new month, or the budget gone.
    expect(budgetAllowsRuns(note, [budget({ raisedCents: 10_000 })], november)).toBe(true);
    expect(budgetAllowsRuns(note, [budget({ spentCents: 40_000 })], november)).toBe(true);
    expect(budgetAllowsRuns(note, [budget({ spentCents: 50_000, heldCents: 10_000 })], november)).toBe(false);
    expect(budgetAllowsRuns(note, [budget()], new Date("2026-12-01T00:00:00.000Z"))).toBe(true);
    expect(budgetAllowsRuns(note, [], november)).toBe(true);
  });

  it("renders the note with Ask to go over and Dismiss, and nothing for a chat without one", () => {
    const workspaceId = "ws-notes-2";
    // This month's refusal, so the note stays whenever the test runs.
    const current: BudgetNote = { ...note, refusal: { ...note.refusal, month: currentMonth() } };
    budgetNotes(workspaceId).set("chat-1", current);
    const active = { me: { user: { id: "u-1", name: "Casey Carter" } }, workspace: { id: workspaceId, name: "Northwind", slug: "northwind", role: "member" } } as unknown as ActiveWorkspace;
    const render = (chatId: string) =>
      renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          createElement(ActiveWorkspaceContext.Provider, { value: active }, createElement(ChatBudgetNote, { workspaceId, chatId })),
        ),
      );
    const html = render("chat-1");
    expect(html).toContain(budgetNoteText(current).replace(/'/g, "&#x27;"));
    expect(html).toContain("Ask to go over");
    expect(html).toContain('aria-label="Dismiss"');
    expect(render("chat-2")).toBe("");
  });
});
