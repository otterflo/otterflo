import { describe, expect, it } from "vitest";
import { assetsFromTop, designIndexHtml } from "../index-page.js";

const instagram =
  '<div data-artboard data-oid="k3f9x2ab" data-name="Instagram post" style="width: 1080px; height: 1080px; background: var(--brand-primary);">' +
  '<img data-oid="a1b2c3" data-name="Logo" src="../assets/logo.svg" alt="Acme" style="width: 160px;">' +
  '<div data-oid="d4e5f6" style="background: url(&quot;../assets/bg.png&quot;);"></div></div>';
const story = '<div data-artboard data-oid="p0q1r2cd" data-name="Story" style="width: 1080px; height: auto;"><h1 data-oid="h1h1h1">Hi</h1></div>';

describe("designIndexHtml", () => {
  const page = designIndexHtml({
    title: "Social posts",
    artboards: [
      { id: "k3f9x2ab", name: "Instagram post", html: instagram, width: 1080, height: 1080 },
      { id: "p0q1r2cd", name: "Story", html: story, width: 1080, height: null },
    ],
    css: ":root, :host {\n  --brand-primary: #4338CA;\n}\n",
  });

  it("shows every artboard in order, each at its size with its name", () => {
    expect(page.startsWith("<!doctype html>")).toBe(true);
    expect(page).toContain("<title>Social posts</title>");
    expect(page.indexOf('id="artboard-k3f9x2ab"')).toBeLessThan(page.indexOf('id="artboard-p0q1r2cd"'));
    expect(page).toContain("<figcaption>Instagram post <span>1080 × 1080</span></figcaption>");
    expect(page).toContain("<figcaption>Story <span>1080 × auto</span></figcaption>");
    expect(page).toContain("width: 1080px; height: 1080px;");
    expect(page).toContain("--brand-primary: #4338CA;");
  });

  it("shares the design's assets, seen from its top", () => {
    expect(page).toContain('src="assets/logo.svg"');
    expect(page).toContain("url('assets/bg.png')");
    expect(page).not.toContain("../assets/");
  });

  it("is the same text for the same design", () => {
    const again = designIndexHtml({
      title: "Social posts",
      artboards: [
        { id: "k3f9x2ab", name: "Instagram post", html: instagram, width: 1080, height: 1080 },
        { id: "p0q1r2cd", name: "Story", html: story, width: 1080, height: null },
      ],
      css: ":root, :host {\n  --brand-primary: #4338CA;\n}\n",
    });
    expect(again).toBe(page);
  });

  it("keeps script and outside URLs out, and escapes names", () => {
    const unsafe = designIndexHtml({
      title: "<Deck>",
      artboards: [
        {
          id: "k3f9x2ab",
          name: 'Ad "A" <b>',
          html: '<div data-artboard data-oid="k3f9x2ab" style="width: 10px; height: 10px;"><script>alert(1)</script><img src="https://example.com/x.png"></div>',
          width: 10,
          height: 10,
        },
      ],
      css: "</style><script>alert(1)</script>",
    });
    expect(unsafe).toContain("<title>&lt;Deck&gt;</title>");
    expect(unsafe).toContain("Ad &quot;A&quot; &lt;b&gt;");
    expect(unsafe).not.toContain("<script>");
    expect(unsafe).not.toContain("example.com");
  });

  it("works with no artboards", () => {
    expect(designIndexHtml({ title: "Empty", artboards: [] })).toContain('<main class="otterflo-board">\n</main>');
  });
});

describe("assetsFromTop", () => {
  it("rewrites only asset URLs", () => {
    expect(assetsFromTop(`<img src="../assets/a.png"><p>../assets/ in text</p>`)).toBe(`<img src="assets/a.png"><p>../assets/ in text</p>`);
  });
});
