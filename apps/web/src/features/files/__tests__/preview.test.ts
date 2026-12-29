import { describe, expect, it } from "vitest";
import { fileKind } from "../file-kinds";
import { blobPreview, PDF_MEDIA_TYPE, SVG_MEDIA_TYPE } from "../preview";

const PAGE = '<!doctype html><script>parent.document.title = "pwned"</script>';
const html = (type = "text/html") => new Blob([PAGE], { type });

describe("fileKind", () => {
  it("takes TypeScript for code, though its endings are a video's too", () => {
    for (const name of ["app.ts", "vite.config.mts", "old.cts"]) {
      for (const mediaType of ["video/mp2t", "video/vnd.dlna.mpeg-tts", "application/octet-stream", null]) expect(fileKind(name, mediaType)).toBe("text");
    }
    expect(fileKind("clip.mp4", "video/mp4")).toBe("other");
  });
});

describe("blobPreview", () => {
  it("never hands a version stored as text/html on a .pdf file to the PDF frame", () => {
    for (const mediaType of ["text/html", "text/html; charset=utf-8", "TEXT/HTML", "application/xhtml+xml", "image/svg+xml"]) {
      const preview = blobPreview("plan.pdf", { blob: html(mediaType), mediaType });
      expect(preview.kind).not.toBe("pdf");
    }
    expect(blobPreview("plan.pdf", { blob: html(), mediaType: "text/html" })).toEqual({ kind: "none", mediaType: "text/html" });
  });

  it("rebuilds a PDF whose stored type isn't application/pdf, so it can only open in the PDF viewer", async () => {
    // Stored without a type: the name says PDF, so it frames, but as a PDF whatever its bytes.
    const preview = blobPreview("plan.pdf", { blob: html("application/octet-stream"), mediaType: "application/octet-stream" });
    expect(preview.kind).toBe("pdf");
    if (preview.kind !== "pdf") return;
    expect(preview.blob.type).toBe(PDF_MEDIA_TYPE);
    expect(await preview.blob.text()).toBe(PAGE);

    const untyped = blobPreview("plan.pdf", { blob: new Blob([PAGE]), mediaType: null });
    expect(untyped.kind === "pdf" && untyped.blob.type).toBe(PDF_MEDIA_TYPE);
  });

  it("keeps a real PDF's blob as it is", () => {
    const blob = new Blob(["%PDF-1.4"], { type: PDF_MEDIA_TYPE });
    const preview = blobPreview("plan.pdf", { blob, mediaType: PDF_MEDIA_TYPE });
    expect(preview).toEqual({ kind: "pdf", blob });
  });

  it("follows the version's own type, not the name: an image version shows as an image", () => {
    const blob = new Blob(["<svg/>"], { type: "image/svg+xml" });
    expect(blobPreview("plan.pdf", { blob, mediaType: "image/svg+xml" })).toEqual({ kind: "image", blob });
    expect(blobPreview("chart.png", { blob: html(), mediaType: "text/html" }).kind).toBe("none");
  });
});

describe("blobPreview for an SVG", () => {
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"/>';

  it("types an SVG stored untyped as one, so an <img> draws it", async () => {
    for (const mediaType of ["application/octet-stream", null]) {
      const preview = blobPreview("mark.svg", { blob: new Blob([SVG], { type: mediaType ?? "" }), mediaType });
      expect(preview.kind).toBe("image");
      if (preview.kind !== "image") return;
      expect(preview.blob.type).toBe(SVG_MEDIA_TYPE);
      expect(await preview.blob.text()).toBe(SVG);
    }
  });

  it("keeps a typed SVG's blob, and a PNG version of a .svg file a PNG", () => {
    const blob = new Blob([SVG], { type: SVG_MEDIA_TYPE });
    expect(blobPreview("mark.svg", { blob, mediaType: SVG_MEDIA_TYPE })).toEqual({ kind: "image", blob });
    const png = new Blob(["png"], { type: "image/png" });
    expect(blobPreview("mark.svg", { blob: png, mediaType: "image/png" })).toEqual({ kind: "image", blob: png });
  });
});
