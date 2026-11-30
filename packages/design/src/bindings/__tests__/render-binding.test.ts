import { describe, expect, it } from "vitest";
import { sanitizeArtboard } from "../../sanitize.js";
import type { Binding, BindingResult } from "../../types.js";
import { fillBindings } from "../fill-bindings.js";
import { formatValue, renderBinding } from "../render-binding.js";

const bars: Binding = {
  source: "3f0c0000-0000-4000-8000-000000000000",
  sql: "select plan, sum(amount) as revenue from invoices group by plan",
  shape: "bars",
  fields: { label: "plan", value: "revenue" },
  format: { style: "currency", currency: "USD", compact: true },
  refresh: "hourly",
  title: "Q4 revenue by plan",
};

const result = (status: BindingResult["status"], rows: BindingResult["rows"], access = "visible"): BindingResult => ({
  id: "rv7k2m",
  status,
  columns: [
    { name: "plan", access: "visible" },
    { name: "revenue", access },
  ],
  rows,
  refreshedAt: "2026-11-25T09:00:00.000Z",
  ms: 41,
});

const REVENUE = [
  { plan: "Starter", revenue: "210000" },
  { plan: "Team", revenue: "640000" },
  { plan: "Business", revenue: "720000" },
  { plan: "Enterprise", revenue: "270000" },
];

/** An artboard holding `html` in a bound element, as the sanitizer would keep it. */
const sanitized = (html: string) =>
  sanitizeArtboard(`<div data-artboard data-oid="k3f9x2ab" style="width: 1080px; height: 1080px;"><div data-oid="g7h8i9" data-bind="rv7k2m">${html}</div></div>`);

describe("formatValue", () => {
  it("writes numbers the binding's way", () => {
    expect(formatValue("1840000", { style: "currency", currency: "USD", compact: true })).toBe("$1.84M");
    expect(formatValue(210000, { style: "currency", currency: "usd" })).toBe("$210,000");
    expect(formatValue("12.5", { style: "currency", currency: "EUR" })).toBe("€12.50");
    expect(formatValue(0.186, { style: "percent" })).toBe("18.6%");
    expect(formatValue(312, { style: "number" })).toBe("312");
    expect(formatValue(1234.5678)).toBe("1,234.57");
    expect(formatValue(3.14159, { style: "number", digits: 3 })).toBe("3.142");
  });

  it("leaves text, masked values and nulls as they are", () => {
    expect(formatValue("k•••@acme.example", { style: "currency" })).toBe("k•••@acme.example");
    expect(formatValue("Team")).toBe("Team");
    expect(formatValue(null)).toBe("—");
  });
});

describe("renderBinding", () => {
  it("draws bars to scale, in the brand's primary color", () => {
    const html = renderBinding(bars, result("ok", REVENUE));
    expect(html).toContain("Q4 revenue by plan");
    for (const text of ["Starter", "$210K", "$640K", "$720K", "$270K"]) expect(html).toContain(text);
    expect(html).toContain("width: 100%;");
    expect(html).toContain("width: 29.2%;");
    expect(html).toContain("background-color: var(--brand-primary);");
    expect(html).not.toContain("Hidden for you");
  });

  it("draws a value", () => {
    const html = renderBinding({ ...bars, shape: "value", fields: { value: "total" } }, { ...result("ok", [{ total: "1840000" }]), columns: [{ name: "total", access: "visible" }] });
    expect(html).toContain("$1.84M");
    expect(html).not.toContain("Live data");
  });

  it("draws masked values as the masks wrote them, with Hidden for you", () => {
    const html = renderBinding(
      { ...bars, fields: { label: "plan", value: "email" }, format: undefined },
      {
        ...result("masked", [{ plan: "Team", email: "k•••@acme.example" }]),
        columns: [
          { name: "plan", access: "visible" },
          { name: "email", access: "masked" },
        ],
      },
    );
    expect(html).toContain("Hidden for you");
    expect(html).toContain("k•••@acme.example");
    expect(html).not.toContain("var(--brand-primary)");
  });

  it("never draws a value without a result, or for hidden and failed ones", () => {
    for (const shape of ["value", "bars", "line", "table"] as const) {
      const binding = { ...bars, shape };
      expect(renderBinding(binding, null)).toContain("Live data");
      const hidden = renderBinding(binding, { ...result("hidden", []), columns: [] });
      expect(hidden).toContain("Hidden for you");
      expect(renderBinding(binding, { ...result("error", []), columns: [], error: "Unknown column revenue." })).toMatch(/Couldn(&#39;|')t load/);
      for (const html of [renderBinding(binding, null), hidden]) {
        expect(html).not.toMatch(/\$\d/);
      }
    }
  });

  it("draws a line and a table", () => {
    const line = renderBinding({ ...bars, shape: "line" }, result("ok", REVENUE));
    expect(line).toMatch(/<polyline points="0,\d+(\.\d)? 100,[\d.]+ 200,4 300,[\d.]+"/);
    expect(line).toContain("$270K");
    const table = renderBinding({ ...bars, shape: "table" }, result("ok", REVENUE));
    expect(table).toContain("<th");
    expect(table).toContain("$640K");
    expect(table.match(/<tr>/g)).toHaveLength(5);
  });

  it("escapes what the database returns", () => {
    const html = renderBinding(bars, result("ok", [{ plan: '<img src=x onerror="alert(1)">', revenue: "1" }]));
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("draws only what an artboard may hold, so the sanitizer takes nothing out", () => {
    const cases: Array<[Binding, BindingResult | null]> = [];
    for (const shape of ["value", "bars", "line", "table"] as const) {
      const binding = { ...bars, shape };
      cases.push([binding, null], [binding, result("ok", REVENUE)], [binding, result("masked", [{ plan: "Team", revenue: "•••" }], "masked")]);
      cases.push([binding, { ...result("hidden", []), columns: [] }], [binding, { ...result("error", []), columns: [], error: "x" }]);
    }
    for (const [binding, answer] of cases) {
      const { removed } = sanitized(renderBinding(binding, answer));
      expect({ shape: binding.shape, status: answer?.status ?? "none", removed }).toEqual({ shape: binding.shape, status: answer?.status ?? "none", removed: [] });
    }
  });
});

describe("fillBindings", () => {
  const artboard =
    '<div data-artboard data-oid="k3f9x2ab" style="width: 1200px; height: 1760px;">' +
    '<h1 data-oid="d4e5f6" style="font-size: 96px;">A strong close</h1>' +
    '<div data-oid="g7h8i9" data-name="Revenue chart" data-bind="rv7k2m" style="height: 240px;">placeholder</div>' +
    '<div data-oid="z9y8x7" data-bind="gone01">kept</div>' +
    "</div>";

  it("draws each bound element with its result, and keeps everything else", () => {
    const html = fillBindings(artboard, { rv7k2m: bars }, new Map([["rv7k2m", result("ok", REVENUE)]]));
    expect(html).toContain("$720K");
    expect(html).not.toContain("placeholder");
    expect(html).toContain("A strong close");
    expect(html).toContain("kept");
    expect(html).toContain('data-bind="rv7k2m"');
    // Every element drawn has an id, and none takes one already in the artboard.
    const ids = [...html.matchAll(/data-oid="([a-z0-9]+)"/g)].map((match) => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("draws placeholders when there are no results", () => {
    const html = fillBindings(artboard, { rv7k2m: bars }, null);
    expect(html).toContain("Live data");
    expect(html).not.toMatch(/\$\d/);
  });
});
