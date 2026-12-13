import { describe, expect, it } from "vitest";
import nginx from "../../../../../../../../.docker/web/nginx.conf?raw";
import { FRAME_HEADER_POLICY, frameDocument, framePolicy } from "../frame-document";

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(";").map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/);
      return [name, sources];
    }),
  );
}

describe("the sandbox frame's policies", () => {
  const meta = directives(framePolicy("abc="));
  const header = directives(FRAME_HEADER_POLICY);

  it("block every request: no network, images, fonts, styles, frames or forms", () => {
    for (const policy of [meta, header]) {
      expect(policy.get("default-src")).toEqual(["'none'"]);
      expect(policy.get("connect-src")).toEqual(["'none'"]);
      expect(policy.get("frame-src")).toEqual(["'none'"]);
      expect(policy.get("form-action")).toEqual(["'none'"]);
      expect(policy.get("base-uri")).toEqual(["'none'"]);
      expect(policy.has("img-src")).toBe(false);
    }
  });

  it("run scripts by hash only, with eval and WebAssembly, and workers from blob: only", () => {
    expect(meta.get("script-src")).toEqual(["'sha256-abc='", "'unsafe-eval'", "'wasm-unsafe-eval'"]);
    expect(meta.get("worker-src")).toEqual(["blob:"]);
    // No host, no 'self', no data:, no 'strict-dynamic': nothing loads from a URL.
    for (const policy of [meta, header]) {
      for (const source of policy.get("script-src") ?? []) expect(source).toMatch(/^'/);
      expect(policy.get("script-src")).not.toContain("'self'");
    }
  });

  it("sandbox the page wherever it opens, and let only the app frame it (headers)", () => {
    expect(header.get("sandbox")).toEqual(["allow-scripts"]);
    expect(header.get("frame-ancestors")).toEqual(["'self'"]);
  });

  it("are what the web image's nginx sends for /kind-sandbox.html", () => {
    const block = /location = \/kind-sandbox\.html \{([\s\S]*?)\n {8}\}/.exec(nginx)?.[1] ?? "";
    expect(block).toContain(`add_header Content-Security-Policy "${FRAME_HEADER_POLICY}" always;`);
    expect(block).toContain('add_header X-Frame-Options "SAMEORIGIN" always;');
  });
});

describe("frameDocument", () => {
  it("puts the policy before the one script", () => {
    const html = frameDocument("console.log(1)", "abc=");
    expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("<script>"));
    expect(html).toContain("<script>console.log(1)</script>");
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  it("refuses a script that would end its own tag", () => {
    expect(() => frameDocument('const a = "</script><script>alert(1)";', "x")).toThrow(/<\/script>/);
  });
});
