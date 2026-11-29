import { describe, expect, it } from "vitest";
import { modelOptions } from "../agent-rules";
import type { ModelProvider } from "../api";
import { allowanceMonth, allowancePercent, allowanceResets, cloudModelsRow, cloudRowLine, modelDotClass, ownProviders } from "../cloud-models";
import { CLOUD_ROW } from "./cloud-fixtures";

const NOV = new Date("2026-11-20T12:00:00Z");

describe("the Otterflo Cloud models row (W133)", () => {
  it("finds the row, and the workspace's own providers apart from it", () => {
    const own: ModelProvider = { ...CLOUD_ROW, id: "p1", label: "Anthropic", included: undefined, cloud: undefined, createdAt: "2026-11-01T00:00:00Z" };
    expect(cloudModelsRow([CLOUD_ROW])?.id).toBe("cloud");
    expect(cloudModelsRow([own])).toBeNull();
    expect(cloudModelsRow(undefined)).toBeNull();
    expect(ownProviders([CLOUD_ROW])).toEqual([]);
    expect(ownProviders([own, CLOUD_ROW]).map((provider) => provider.id)).toEqual(["p1"]);
  });

  it("reads use as a whole percent of this month's allowance, at most 100, and nothing without one", () => {
    expect(allowancePercent({ used: 31_000_000, limit: 50_000_000 })).toBe(62);
    expect(allowancePercent({ used: 80_000_000, limit: 50_000_000 })).toBe(100);
    expect(allowancePercent({ used: 5, limit: null })).toBeNull();
    expect(allowancePercent({ used: 5, limit: 0 })).toBeNull();
    expect(allowancePercent(null)).toBeNull();
  });

  it("names the month it counts and the day it starts again, in UTC", () => {
    expect(allowanceMonth(NOV)).toBe("November");
    expect(allowanceResets(NOV)).toBe("Dec 1");
    expect(allowanceResets(new Date("2026-12-31T23:30:00Z"))).toBe("Jan 1");
  });

  it("says what the row is for, or its state in place of it", () => {
    expect(cloudRowLine(CLOUD_ROW.cloud!, "Acme", NOV)).toEqual({ text: "Included in this server’s plan · used until Acme adds a provider of its own", tone: "muted" });
    expect(cloudRowLine({ ...CLOUD_ROW.cloud!, state: "plan_limit" }, "Acme", NOV)).toEqual({ text: "Allowance used up until Dec 1", tone: "warning" });
    expect(cloudRowLine({ ...CLOUD_ROW.cloud!, state: "unavailable" }, "Acme", NOV).tone).toBe("warning");
  });

  it("offers the cloud's models in the Defaults by their own provider and name, marked as the cloud's", () => {
    const options = modelOptions([CLOUD_ROW]);
    expect(options.map((option) => [option.key, option.label, option.source])).toEqual([
      ["anthropic:claude-opus-5-5", "Claude Opus 5.5", "cloud"],
      ["anthropic:claude-haiku-5-5", "Claude Haiku 5.5", "cloud"],
      ["openai:gpt-5.2", "GPT-5.2", "cloud"],
    ]);
  });

  it("draws Anthropic's dot in clay and OpenAI's in ink", () => {
    expect(modelDotClass("anthropic")).toContain("#D97757");
    expect(modelDotClass("openai")).toBe("bg-foreground");
  });
});
