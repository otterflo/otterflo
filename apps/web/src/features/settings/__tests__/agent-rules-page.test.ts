import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { ToolsTable } from "../agent-rules-page";
import type { ToolInfo, ToolRuleOverride } from "../api";

const write = { id: "write", title: "Write files" };
const tools: ToolInfo[] = [
  { tool: "write_file", title: "Write a file", source: "otterflo", readOnly: false, group: write, default: "allowed", takes: ["allowed", "ask", "off"] },
  { tool: "convert_document", title: "Convert a document", source: "otterflo", readOnly: false, group: write, default: "allowed", takes: ["allowed", "ask", "off"] },
  { tool: "use_secret", title: "Use a secret in a chat", source: "sandbox", readOnly: false, group: { id: "secrets", title: "Use secrets" }, default: "ask", takes: ["ask", "off"] },
];
const sam = { userId: "u-sam", name: "Sam Taylor", image: null };

function render(props: { manage?: boolean; overrides?: ToolRuleOverride[]; writeFile?: "ask" } = {}): string {
  const rules = props.writeFile ? [{ tool: "write_file", rule: props.writeFile, personal: false, updatedAt: "" }] : [];
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(ToolsTable, { tools, rules, overrides: props.overrides, manage: props.manage ?? true, workspaceId: "ws_1" }),
    ),
  );
}

describe("Settings › Agent rules' tools", () => {
  it("says each rule in the same words as everywhere, with a menu that changes it", () => {
    const html = render();
    expect(html).toContain('aria-label="Write files: Always allow"');
    expect(html).toContain('aria-label="Use secrets: Ask first"');
    expect(html).not.toMatch(/>(Allowed|Ask|Off)</);
  });

  it("opens every group of several tools, also when they agree", () => {
    const html = render();
    expect(html).toContain('aria-expanded="false" aria-label="Show the 2 tools of Write files"');
    expect(html).not.toContain("tools of Use secrets");
  });

  it("offers one rule for all of a group whose tools differ", () => {
    expect(render({ writeFile: "ask" })).toContain('aria-label="Write files: Set all"');
  });

  it("shows members the rules without a menu", () => {
    const html = render({ manage: false, writeFile: "ask" });
    expect(html).toContain("Different rules");
    expect(html).toContain("Ask first");
    expect(html).not.toContain('aria-haspopup="menu"');
  });

  it("names who always allows a tool, and has no column for it while nobody does", () => {
    expect(render({ overrides: [{ tool: "write_file", rule: "ask", user: sam }] })).not.toContain("Always allowed by");
    const html = render({ overrides: [{ tool: "write_file", rule: "allowed", user: sam }] });
    expect(html).toContain("Always allowed by");
    expect(html).toContain("Sam Taylor");
    expect(html).toContain("None");
  });
});
