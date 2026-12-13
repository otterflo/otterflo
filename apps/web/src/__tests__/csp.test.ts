import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, productionUrls, withContentSecurityPolicy } from "../csp";

const policy = contentSecurityPolicy({
  apiUrl: "https://api.otterflo.example/",
  storageUrl: "https://storage.otterflo.example/v1",
});

function directive(name: string): string[] {
  const entry = policy.split("; ").find((part) => part.startsWith(`${name} `));
  return entry ? entry.split(" ").slice(1) : [];
}

describe("contentSecurityPolicy", () => {
  it("runs only the app's own scripts and Turnstile's, and no plugins", () => {
    expect(directive("script-src")).toEqual(["'self'", "https://challenges.cloudflare.com"]);
    expect(directive("object-src")).toEqual(["'none'"]);
    expect(directive("default-src")).toEqual(["'self'"]);
    expect(policy).not.toContain("unsafe-eval");
    expect(directive("script-src")).not.toContain("'unsafe-inline'");
  });

  it("loads remote images from the API, storage and Google's profile picture hosts only", () => {
    expect(directive("img-src")).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://api.otterflo.example",
      "https://storage.otterflo.example",
      "https://lh3.googleusercontent.com",
      "https://lh4.googleusercontent.com",
      "https://lh5.googleusercontent.com",
      "https://lh6.googleusercontent.com",
    ]);
  });

  it("connects to the API and storage only, including storage's change feed socket", () => {
    expect(directive("connect-src")).toEqual([
      "'self'",
      "https://api.otterflo.example",
      "https://storage.otterflo.example",
      "wss://storage.otterflo.example",
    ]);
  });

  it("uses ws: for a plain-http storage, and keeps ports", () => {
    const local = contentSecurityPolicy({ apiUrl: "http://localhost:4302", storageUrl: "http://storage.localhost:4300" });
    expect(local).toContain("connect-src 'self' http://localhost:4302 http://storage.localhost:4300 ws://storage.localhost:4300;");
  });

  it("frames its own pages (the design sandbox), blob: URLs (the PDF preview) and Turnstile only", () => {
    // The CAD and PCB sandbox's page, the PDF preview, and Turnstile's frame on sign-up.
    expect(directive("frame-src")).toEqual(["'self'", "blob:", "https://challenges.cloudflare.com"]);
  });

  it("names each origin once when the API and storage share one", () => {
    const shared = contentSecurityPolicy({ apiUrl: "https://otterflo.example/api", storageUrl: "https://otterflo.example/storage" });
    expect(shared).toContain("img-src 'self' data: blob: https://otterflo.example https://lh3.googleusercontent.com");
  });
});

describe("withContentSecurityPolicy", () => {
  const page = [
    "<!doctype html>",
    "<html>",
    "  <head>",
    '    <meta charset="UTF-8" />',
    '    <script type="module" crossorigin src="/assets/index.js"></script>',
    "  </head>",
    "</html>",
  ].join("\n");

  it("puts the policy right after the charset, before any script", () => {
    const html = withContentSecurityPolicy(page, policy);
    const meta = html.indexOf('http-equiv="Content-Security-Policy"');
    expect(meta).toBeGreaterThan(html.indexOf("<meta charset"));
    expect(meta).toBeLessThan(html.indexOf("<script"));
    expect(html).toContain(`content="${policy}"`);
  });

  it("refuses a page it can't place the policy in", () => {
    expect(() => withContentSecurityPolicy("<html><head></head></html>", policy)).toThrow(/charset/);
    expect(() => withContentSecurityPolicy('<script src="/x.js"></script><meta charset="UTF-8">', policy)).toThrow(/script/);
  });
});

describe("productionUrls", () => {
  it("stops a production build without the API and storage URLs, and says what to set", () => {
    expect(() => productionUrls({})).toThrow(/VITE_API_URL .*and VITE_STORAGE_URL/);
    expect(() => productionUrls({ VITE_API_URL: "https://api.otterflo.example", VITE_STORAGE_URL: "  " })).toThrow(
      /needs VITE_STORAGE_URL \(the storage service's public URL/,
    );
    expect(() => productionUrls({ VITE_STORAGE_URL: "https://storage.otterflo.example" })).toThrow(/needs VITE_API_URL/);
  });

  it("passes the URLs on when both are set", () => {
    expect(productionUrls({ VITE_API_URL: " https://api.otterflo.example ", VITE_STORAGE_URL: "https://storage.otterflo.example" })).toEqual({
      apiUrl: "https://api.otterflo.example",
      storageUrl: "https://storage.otterflo.example",
    });
  });
});
