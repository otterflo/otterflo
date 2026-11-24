import { describe, expect, it, vi } from "vitest";
import type { DownloadLink } from "@/lib/storage/types";
import {
  DownloadLinks,
  DRAG_MIN_LEFT_MS,
  LINK_LIFETIME_MS,
  REFRESH_BEFORE_MS,
  downloadUrlValue,
  downloadsBase,
  dragFileName,
  supportsDragOut,
} from "../drag-out";

function link(overrides: Partial<DownloadLink> = {}): DownloadLink {
  return {
    ticket: "eyJhbGciOiJIUzI1NiJ9.eyJub2RlIjoiMSJ9.c2ln",
    path: "/v1/downloads/eyJhbGciOiJIUzI1NiJ9.eyJub2RlIjoiMSJ9.c2ln",
    name: "plan.md",
    mediaType: "text/markdown",
    size: 42,
    version: 3,
    expiresAt: "2026-11-24T12:02:00.000Z",
    ...overrides,
  };
}

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("the DownloadURL value", () => {
  it("is type, name and an absolute link on the page's origin", () => {
    const base = downloadsBase("", "http://app.otterflo.localhost:4300");
    expect(downloadUrlValue(link(), base)).toBe(
      "text/markdown:plan.md:http://app.otterflo.localhost:4300/_downloads/eyJhbGciOiJIUzI1NiJ9.eyJub2RlIjoiMSJ9.c2ln",
    );
  });

  it("uses a configured base, without a trailing slash", () => {
    expect(downloadsBase("https://files.fernway.example/dl/", "https://app.fernway.example")).toBe("https://files.fernway.example/dl");
  });

  it("keeps colons and control characters out of the name, which would split the value", () => {
    expect(dragFileName("Q3: plan.md")).toBe("Q3- plan.md");
    expect(dragFileName("a\u0000b\nc.txt")).toBe("a-b-c.txt");
    expect(dragFileName("   ")).toBe("download");
    expect(dragFileName("Résumé – Fernway.pdf")).toBe("Résumé – Fernway.pdf");
  });

  it("sends the media type's essence, and octet-stream for one it can't carry", () => {
    const base = "http://app.example/_downloads";
    expect(downloadUrlValue(link({ mediaType: "text/csv; charset=utf-8" }), base)).toMatch(/^text\/csv:plan\.md:/);
    expect(downloadUrlValue(link({ mediaType: "weird:type" }), base)).toMatch(/^application\/octet-stream:plan\.md:/);
    expect(downloadUrlValue(link({ mediaType: "" }), base)).toMatch(/^application\/octet-stream:/);
  });
});

describe("which browsers drag files out", () => {
  it("desktop Chromium does", () => {
    expect(supportsDragOut({ userAgent: "", userAgentData: { brands: [{ brand: "Chromium" }, { brand: "Google Chrome" }], mobile: false } })).toBe(true);
    expect(
      supportsDragOut({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36" }),
    ).toBe(true);
  });

  it("Safari, Firefox and phones don't", () => {
    expect(
      supportsDragOut({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15" }),
    ).toBe(false);
    expect(supportsDragOut({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:145.0) Gecko/20100101 Firefox/145.0" })).toBe(false);
    expect(supportsDragOut({ userAgent: "", userAgentData: { brands: [{ brand: "Chromium" }], mobile: true } })).toBe(false);
    expect(
      supportsDragOut({ userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36" }),
    ).toBe(false);
    expect(supportsDragOut(undefined)).toBe(false);
  });
});

describe("download links ahead of a drag", () => {
  it("has nothing for a drag until the link arrives, then hands it over", async () => {
    let now = 1_000_000;
    const create = vi.fn(async () => link());
    const links = new DownloadLinks(create, () => now);
    expect(links.ready("file-1", 3)).toBeNull();
    links.prefetch("file-1", 3);
    expect(links.ready("file-1", 3)).toBeNull();
    await settle();
    expect(links.ready("file-1", 3)?.ticket).toBe(link().ticket);
    now += 1000;
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("asks once per file at a time, and not again while the link has time to spare", async () => {
    let now = 0;
    let resolve: (value: DownloadLink) => void = () => {};
    const create = vi.fn(() => new Promise<DownloadLink>((done) => (resolve = done)));
    const links = new DownloadLinks(create, () => now);
    links.prefetch("file-1", 3);
    links.prefetch("file-1", 3);
    expect(create).toHaveBeenCalledTimes(1);
    resolve(link());
    await settle();
    now = LINK_LIFETIME_MS - REFRESH_BEFORE_MS - 1;
    links.prefetch("file-1", 3);
    expect(create).toHaveBeenCalledTimes(1);
    now = LINK_LIFETIME_MS - REFRESH_BEFORE_MS + 1;
    links.prefetch("file-1", 3);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("counts the link's time from when it arrived, whatever the computer's clock says", async () => {
    let now = 5;
    const links = new DownloadLinks(async () => link({ expiresAt: "1999-01-01T00:00:00.000Z" }), () => now);
    links.prefetch("file-1", 3);
    await settle();
    expect(links.ready("file-1", 3)).not.toBeNull();
    now = 5 + LINK_LIFETIME_MS - DRAG_MIN_LEFT_MS;
    expect(links.ready("file-1", 3)).not.toBeNull();
    now += 1;
    expect(links.ready("file-1", 3)).toBeNull();
  });

  it("doesn't hand over a link to an older version of the file", async () => {
    const create = vi.fn(async () => link({ version: 3 }));
    const links = new DownloadLinks(create, () => 0);
    links.prefetch("file-1", 3);
    await settle();
    expect(links.ready("file-1", 4)).toBeNull();
    links.prefetch("file-1", 4);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("drags without a link when asking fails, and asks again next time", async () => {
    const create = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(link());
    const links = new DownloadLinks(create, () => 0);
    links.prefetch("file-1", 3);
    await settle();
    expect(links.ready("file-1", 3)).toBeNull();
    links.prefetch("file-1", 3);
    await settle();
    expect(links.ready("file-1", 3)).not.toBeNull();
  });
});
