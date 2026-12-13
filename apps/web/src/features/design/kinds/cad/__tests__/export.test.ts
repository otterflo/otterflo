import { describe, expect, it, vi } from "vitest";
import type { KindDesign, KindExportContext } from "../../registry";
import { EXPORT_FORMATS, exportCad } from "../export";

const design: KindDesign = {
  nodeId: "node-bracket",
  path: "/Acme/Hardware/Shelf bracket",
  name: "Shelf bracket",
  manifest: { format: 1, order: [], bindings: {}, kind: "cad", units: "mm" },
  files: {
    "model.js": { nodeId: "n1", text: "export default function model({ cad }) { return cad.box({ size: [10, 10, 10] }); }", version: 3 },
    "params.json": { nodeId: "n2", text: '{ "width": 24 }\n', version: 2 },
  },
};

function context(format: string | null) {
  const bytes = new Uint8Array([1, 2, 3]);
  const run = vi.fn(async (_op: string, input: unknown) => ({ name: `shelf-bracket.${(input as { format: string }).format}`, bytes }));
  const writeFile = vi.fn(async (_path: string, _data: Uint8Array | string, _type?: string) => {});
  const download = vi.fn((_name: string, _data: Uint8Array | string, _type?: string) => {});
  const ctx: KindExportContext = { design, runner: { run: run as KindExportContext["runner"]["run"] }, format, writeFile, download };
  return { ctx, run, writeFile, download, bytes };
}

describe("exportCad", () => {
  it("offers STL, 3MF and GLB", () => {
    expect(EXPORT_FORMATS.map((format) => format.label)).toEqual(["STL", "3MF", "GLB"]);
  });

  it("builds through the runner with the files as they are, writes exports/ and downloads", async () => {
    const { ctx, run, writeFile, download, bytes } = context("3mf");
    const result = await exportCad(ctx);
    expect(run).toHaveBeenCalledWith("export", {
      files: { "model.js": design.files["model.js"]!.text, "params.json": design.files["params.json"]!.text },
      format: "3mf",
      name: "Shelf bracket",
    });
    expect(writeFile).toHaveBeenCalledWith("exports/shelf-bracket.3mf", bytes, "model/3mf");
    expect(download).toHaveBeenCalledWith("shelf-bracket.3mf", bytes, "model/3mf");
    expect(result.name).toBe("shelf-bracket.3mf");
  });

  it("makes an STL when no format was picked", async () => {
    const { ctx, run } = context(null);
    await exportCad(ctx);
    expect((run.mock.calls[0]![1] as { format: string }).format).toBe("stl");
  });

  it("writes and downloads nothing when the build fails", async () => {
    const { ctx, writeFile, download } = context("glb");
    ctx.runner = { run: () => Promise.reject(new Error("The model didn't build (model.js, line 5): cylinder: unknown argument")) };
    await expect(exportCad(ctx)).rejects.toThrow("line 5");
    expect(writeFile).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  });
});
