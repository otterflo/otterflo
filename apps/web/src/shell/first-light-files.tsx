import { useState } from "react";
import { FirstLightFileIcon, type FirstLightFileKind } from "@otterflo/ui/components/first-light-file-icon";
import { Input } from "@otterflo/ui/components/input";
import { fileIconKind, FILE_EXTENSIONS } from "@/features/files/file-icon-kind";

type Example = [kind: FirstLightFileKind, label: string, stem: string];

const groups: { title: string; examples: Example[] }[] = [
  {
    title: "Documents",
    examples: [
      ["md", "Markdown", "Launch brief"],
      ["text", "Text", "Meeting notes"],
      ["document", "Document", "Proposal"],
      ["pdf", "PDF", "Invoice"],
      ["slides", "Slides", "Pitch deck"],
      ["ebook", "E-book", "Field guide"],
      ["note", "Note", "Ideas"],
      ["form", "Form", "New client"],
    ],
  },
  {
    title: "Data",
    examples: [
      ["csv", "CSV", "Inventory"],
      ["spreadsheet", "Spreadsheet", "Forecast"],
      ["database", "Database", "Orders"],
      ["data", "Dataset", "Sales"],
      ["json", "JSON", "catalog"],
      ["xml", "XML", "sitemap"],
      ["notebook", "Notebook", "Demand model"],
      ["chart", "Chart", "Growth"],
    ],
  },
  {
    title: "Media",
    examples: [
      ["image", "Image", "Cover"],
      ["vector", "Vector", "Logo"],
      ["design", "Design", "Gift guide"],
      ["photo", "Raw photo", "Studio shoot"],
      ["video", "Video", "Launch film"],
      ["audio", "Audio", "Voiceover"],
      ["subtitles", "Subtitles", "Captions"],
      ["animation", "Animation", "Intro"],
    ],
  },
  {
    title: "Code",
    examples: [
      ["code", "Source", "main"],
      ["javascript", "JavaScript", "analytics"],
      ["typescript", "TypeScript", "checkout"],
      ["python", "Python", "restock"],
      ["html", "HTML", "index"],
      ["css", "CSS", "theme"],
      ["terminal", "Shell", "deploy"],
      ["config", "Config", "settings"],
    ],
  },
  {
    title: "System",
    examples: [
      ["archive", "Archive", "Press kit"],
      ["package", "Package", "Installer"],
      ["disk", "Disk image", "Backup"],
      ["font", "Font", "Display"],
      ["model", "3D model", "Sample"],
      ["cad", "CAD", "Floor plan"],
      ["app", "App", "Recorder"],
      ["binary", "Binary", "Firmware"],
    ],
  },
  {
    title: "Workspace",
    examples: [
      ["email", "Email", "Order receipt"],
      ["calendar", "Calendar", "Launch day"],
      ["contact", "Contact", "Sam Taylor"],
      ["link", "Link", "Storefront"],
      ["task", "Task", "Confirm shipping"],
      ["project", "Project", "Holiday drop"],
      ["lock", "Protected", "Certificate"],
      ["file", "Other", "Export.unknown"],
    ],
  },
];

type Preview = { name: string; role?: "project" | "task" };
const labels = new Map(groups.flatMap(({ examples }) => examples.map(([kind, label]) => [kind, label] as const)));

function exampleFile(kind: FirstLightFileKind, stem: string): Preview {
  // These are workspace roles, so their display names don't need invented extensions.
  if (kind === "task" || kind === "project") return { name: stem, role: kind };
  const extension = kind === "lock" ? "crt" : FILE_EXTENSIONS[kind]?.[0];
  return { name: extension ? `${stem}.${extension}` : stem };
}

export function FirstLightFiles() {
  const [preview, setPreview] = useState<Preview>({ name: "Launch brief.md" });
  const name = preview.name.trim();
  const current = preview.role ?? (name ? fileIconKind(name) : "file");
  return (
    <div className="@container">
      <div className="mb-7 grid grid-cols-2 gap-x-5 gap-y-4 @min-[640px]:grid-cols-[1.3fr_1fr_1fr] @min-[800px]:gap-x-10">
        <div className="col-span-2 flex min-w-0 flex-col gap-2 @min-[640px]:col-span-1">
          <div className="flex items-center justify-between gap-2 text-xs">
            <label htmlFor="file-icon-name" className="font-medium">File name</label>
            <span role="status" className="text-muted-foreground">{labels.get(current)}</span>
          </div>
          <Input
            id="file-icon-name"
            size="lg"
            spellCheck={false}
            autoComplete="off"
            placeholder="Try a file name"
            value={preview.name}
            onChange={(event) => setPreview({ name: event.target.value })}
          />
        </div>
        <div className="min-w-0">
          <p className="mb-2 text-xs text-muted-foreground">Sidebar · 16 px</p>
          <div className="flex h-8 items-center gap-1.5 rounded-md bg-sidebar px-2.5 text-[13px]">
            <FirstLightFileIcon kind={current} size={16} />
            <span className="truncate" title={name}>{name || "Untitled"}</span>
          </div>
        </div>
        <div className="min-w-0">
          <p className="mb-2 text-xs text-muted-foreground">Tab · 14 px</p>
          <div className="border-b">
            <div className="flex h-[31px] w-fit max-w-full items-center gap-1.5 rounded-t-md border border-b-0 px-2.5 text-[13px]">
              <FirstLightFileIcon kind={current} size={14} />
              <span className="truncate" title={name}>{name || "Untitled"}</span>
            </div>
          </div>
        </div>
      </div>
      <div aria-label="File icon examples" role="group" className="divide-y border-t">
        {groups.map(({ title, examples }) => (
          <section
            key={title}
            className="grid items-center gap-2 py-3 @min-[800px]:grid-cols-[104px_minmax(0,1fr)] @min-[800px]:py-2"
          >
            <h2 className="text-sm font-medium">{title}</h2>
            <div className="grid grid-cols-2 gap-y-1 @min-[320px]:grid-cols-4 @min-[680px]:grid-cols-8">
              {examples.map(([kind, label, stem]) => {
                const sample = exampleFile(kind, stem);
                return (
                  <button
                    key={kind}
                    type="button"
                    title={sample.name}
                    aria-pressed={current === kind}
                    onClick={() => setPreview(sample)}
                    className="flex h-14 flex-col items-center justify-center gap-1.5 rounded-md text-xs text-muted-foreground hover:bg-sidebar hover:text-foreground focus-visible:outline-primary aria-pressed:bg-tint aria-pressed:text-tint-foreground"
                  >
                    <FirstLightFileIcon kind={kind} size={24} />
                    {label}
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
