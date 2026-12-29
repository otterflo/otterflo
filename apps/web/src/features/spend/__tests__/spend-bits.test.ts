import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BudgetBar, BudgetGauge, MoneyField } from "../spend-bits";

describe("a budget's marks", () => {
  it("fills the gauge from the bottom as spend grows, in one color until it is spent", () => {
    const at77 = renderToStaticMarkup(createElement(BudgetGauge, { percent: 77, level: "ok" }));
    expect(at77).toContain("M3.5 5.57H12.5");
    expect(at77).toContain("fill-primary");
    const at83 = renderToStaticMarkup(createElement(BudgetGauge, { percent: 83, level: "warning" }));
    expect(at83).toContain("fill-primary");
    expect(renderToStaticMarkup(createElement(BudgetGauge, { percent: 0, level: "ok" }))).not.toContain("<path");
  });

  it("turns a spent budget into a solid red mark", () => {
    const spent = renderToStaticMarkup(createElement(BudgetGauge, { percent: 100, level: "spent" }));
    expect(spent).toContain("fill-destructive");
    expect(spent).toContain("M5 8H11");
  });

  it("draws the bar as a meter, without the 80% line once spent", () => {
    const bar = renderToStaticMarkup(createElement(BudgetBar, { fraction: 0.68, level: "ok", marker: 0.8, label: "Acme's budget" }));
    expect(bar).toContain('aria-valuenow="68"');
    expect(bar).toContain("left:80%");
    expect(renderToStaticMarkup(createElement(BudgetBar, { fraction: 1, level: "spent", marker: 0.8 }))).not.toContain("left:80%");
  });

  it("shows a saved limit in dollars, and an empty field as no budget", () => {
    const set = renderToStaticMarkup(createElement(MoneyField, { cents: 120_000, label: "Sales", onSave: async () => undefined }));
    expect(set).toContain('value="1,200"');
    expect(set).not.toMatch(/\bring-/);
    const none = renderToStaticMarkup(createElement(MoneyField, { cents: null, label: "Sales", onSave: async () => undefined }));
    expect(none).toContain('placeholder="No budget"');
  });
});
