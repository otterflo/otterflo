import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GROUPS } from "@/features/plugins/format";
import { FirstLightGallery } from "../first-light-gallery";
import { FirstLightWorkspace } from "../first-light-workspace";

afterEach(() => vi.unstubAllGlobals());

describe("First Light workspace icons", () => {
  it("opens by hash and offers Postgres as a simulated plugin", () => {
    vi.stubGlobal("location", { hash: "#workspace-icons" });
    const gallery = renderToStaticMarkup(createElement(FirstLightGallery));
    expect(gallery).toContain('href="#workspace-icons" aria-current="page"');
    expect(gallery).toContain('aria-label="Connect Postgres"');
    expect(gallery).toContain("Sample connections only");
    expect(gallery).not.toContain('src="https://');
  });

  it("distinguishes mounted items, relation types and local files at sidebar size", () => {
    const page = renderToStaticMarkup(createElement(FirstLightWorkspace));
    const tree = page.split("Connected plugins")[0];
    expect([...tree.matchAll(/data-(?:kind|name)="([a-z]+)"[^>]*width="16"/g)].map(([, kind]) => kind)).toEqual([
      "cube", "project", "repository", "chart", "connection", "table", "view", "materialized", "foreign", "database", "csv",
    ]);
    for (const name of ["Q1 planning", "storefront", "Store analytics", "orders", "daily_sales", "monthly_sales", "warehouse", "orders.db", "orders.csv"]) {
      expect(tree).toContain(`>${name}</span>`);
    }
    expect(page.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(page).toContain("Team Folders / Sales");
    expect(page).toContain(">Store analytics</h2>");
    expect(page).toContain("Postgres connection");
  });

  it("uses the sample providers and all eight plugin categories in catalog order", () => {
    const page = renderToStaticMarkup(createElement(FirstLightWorkspace));
    for (const provider of ["github", "notion", "imap", "postgres"]) {
      expect(page).toContain(`data-provider="${provider}"`);
    }
    const browse = page.slice(page.indexOf("Browse plugins"));
    const categories = [...browse.matchAll(/data-kind="([a-z_]+)"/g)].map(([, id]) => id);
    expect(categories).toHaveLength(8);
    expect(categories).toEqual(GROUPS.map(({ id }) => id));
  });
});
