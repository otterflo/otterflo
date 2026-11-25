import { describe, expect, it } from "vitest";
import type { ModelProvider } from "@/features/settings/api";
import type { Budget, ModelPrice } from "../api";
import {
  budgetInputText,
  capChange,
  capNote,
  capOptions,
  defaultCaps,
  parseBudgetInput,
  parsePriceInput,
  peopleWithoutBudget,
  priceInputText,
  priceRows,
  savedLabel,
} from "../budgets";

const person = (userId: string, name: string): Budget => ({
  id: `b-${userId}`,
  scope: "person",
  team: null,
  person: { userId, name },
  name,
  limitCents: 80_000,
  raisedCents: 0,
  month: "2026-11",
  spentCents: 0,
  heldCents: 0,
  percent: 0,
  updatedAt: null,
  updatedBy: null,
});

describe("a budget's field", () => {
  it("shows whole dollars without cents, and cents when there are some", () => {
    expect(budgetInputText(500_000)).toBe("5,000");
    expect(budgetInputText(1_250)).toBe("12.50");
    expect(budgetInputText(null)).toBe("");
  });

  it("reads dollars as typed, with or without the sign and commas", () => {
    expect(parseBudgetInput("1,200")).toEqual({ kind: "set", cents: 120_000 });
    expect(parseBudgetInput("$12.5")).toEqual({ kind: "set", cents: 1_250 });
    expect(parseBudgetInput(" 0.01 ")).toEqual({ kind: "set", cents: 1 });
  });

  it("takes the budget away when the field is cleared", () => {
    expect(parseBudgetInput("   ")).toEqual({ kind: "clear" });
  });

  it("refuses amounts the API refuses, saying why", () => {
    expect(parseBudgetInput("0")).toMatchObject({ kind: "invalid", message: expect.stringContaining("at least $0.01") });
    expect(parseBudgetInput("1000001")).toMatchObject({ kind: "invalid", message: expect.stringContaining("at most $1,000,000") });
    expect(parseBudgetInput("12.345")).toMatchObject({ kind: "invalid" });
    expect(parseBudgetInput("ten")).toMatchObject({ kind: "invalid" });
    expect(parseBudgetInput("-5")).toMatchObject({ kind: "invalid" });
  });
});

describe("single-run caps", () => {
  it("defaults members to the workspace's run budget, admins to $50 and owners to $1,000", () => {
    expect(defaultCaps(500)).toEqual({ member: 500, admin: 5_000, owner: 100_000 });
    expect(defaultCaps(250_000).member).toBe(100_000);
  });

  it("offers the presets up to $1,000, with the cap set now", () => {
    expect(capOptions(500)).toContain(500);
    expect(capOptions(750)).toContain(750);
    expect(Math.max(...capOptions(500))).toBe(100_000);
    expect(capOptions(750)).toEqual([...capOptions(750)].sort((a, b) => a - b));
  });

  it("sends null for a role set back to its default, so it follows the workspace again", () => {
    expect(capChange("member", 500, 500)).toEqual({ member: null });
    expect(capChange("member", 2_000, 500)).toEqual({ member: 2_000 });
    expect(capChange("owner", 100_000, 500)).toEqual({ owner: null });
  });

  it("notes defaults and an owner cap that matches the admins'", () => {
    expect(capNote("member", { member: 500, admin: 5_000, owner: 100_000 }, 500)).toBe("Workspace default");
    expect(capNote("owner", { member: 500, admin: 5_000, owner: 5_000 }, 500)).toBe("Same as Admins");
    expect(capNote("admin", { member: 500, admin: 5_000, owner: 100_000 }, 500)).toBe("Default");
    expect(capNote("admin", { member: 500, admin: 9_000, owner: 100_000 }, 500)).toBeNull();
  });
});

describe("the Saved line", () => {
  const now = new Date("2026-11-23T15:00:00");
  it("names whoever changed a budget last, with the time today or the day before", () => {
    expect(
      savedLabel(
        [
          { updatedAt: "2026-11-20T09:00:00", updatedBy: { userId: "u1", name: "Alex Morgan" } },
          { updatedAt: "2026-11-23T10:42:00", updatedBy: { userId: "u2", name: "Dana Brooks" } },
        ],
        now,
      ),
    ).toBe("Saved · Dana Brooks, 10:42");
    expect(savedLabel([{ updatedAt: "2026-11-03T10:00:00", updatedBy: null }], now)).toBe("Saved · Nov 3");
    expect(savedLabel([], now)).toBeNull();
  });
});

describe("model prices", () => {
  it("reads prices per million tokens from 0 to $1,000, up to six decimals", () => {
    expect(parsePriceInput("0.20")).toBe(0.2);
    expect(parsePriceInput("$2.4")).toBe(2.4);
    expect(parsePriceInput("0.000001")).toBe(0.000001);
    expect(parsePriceInput("1000.5")).toBeNull();
    expect(parsePriceInput("0.0000001")).toBeNull();
    expect(parsePriceInput("free")).toBeNull();
    expect(priceInputText(0.2)).toBe("0.20");
    expect(priceInputText(0.000_6)).toBe("0.0006");
    expect(priceInputText(null)).toBe("");
  });

  it("lists every model of the workspace's own providers, unpriced ones that ran first", () => {
    const providers = [
      { id: "p1", provider: "openai-compatible", label: "Local models", baseUrl: "http://localhost:11434/v1", models: ["llama-4-maverick", "qwen3-coder"], isDefault: false, hasKey: false, createdAt: "" },
      { id: "p2", provider: "anthropic", label: "Anthropic", baseUrl: null, models: ["claude-opus-5-5"], isDefault: true, hasKey: true, createdAt: "" },
    ] satisfies ModelProvider[];
    const prices: ModelPrice[] = [
      { id: "m1", provider: "openai-compatible", model: "llama-4-maverick", inputUsdPerMTok: 0.2, outputUsdPerMTok: 0.6, cachedInputUsdPerMTok: null, updatedAt: null, updatedBy: null },
      { id: "m2", provider: "openai-compatible", model: "old-model", inputUsdPerMTok: 1, outputUsdPerMTok: 2, cachedInputUsdPerMTok: null, updatedAt: null, updatedBy: null },
    ];
    const rows = priceRows(providers, prices, [
      { model: { provider: "openai-compatible", id: "qwen3-coder" }, costCents: 0, inputTokens: 2_000_000, outputTokens: 100_000, runs: 4 },
    ]);
    expect(rows.map((row) => [row.model, row.source, row.price?.id ?? null, row.tokens])).toEqual([
      ["qwen3-coder", "Local models", null, 2_100_000],
      ["llama-4-maverick", "Local models", "m1", 0],
      ["old-model", "No provider serves it now", "m2", 0],
    ]);
  });
});

describe("people without a budget", () => {
  it("leaves out those who have one, by name", () => {
    const members = [
      { userId: "u3", name: "Marcus Lee", email: "marcus@fernway.test" },
      { userId: "u1", name: "Alex Morgan", email: "alex@fernway.test" },
      { userId: "u2", name: "", email: "aiko@fernway.test" },
    ];
    expect(peopleWithoutBudget(members, [person("u1", "Alex Morgan")]).map((member) => member.userId)).toEqual(["u2", "u3"]);
  });
});
