import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { Alert02Icon, FolderUploadIcon, GithubIcon, HugeiconsIcon, Link01Icon, SecurityCheckIcon, Upload04Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { skillSettingsQuery, skillsClient, useSkillsSettle } from "./api";
import { checkFolderUpload, defaultPlace, githubRepo, githubTree, type SkillPlace } from "./places";
import { PlacePicker, StateChip, useSkillPlaces } from "./skill-bits";
import { SkillIcon } from "./skill-icon";
import type { SkillImport, SkillTarget } from "./types";

/*
 * Add a skill from outside (contracts/skills.md, "Imports"; Paper 3YMP-0): from a GitHub
 * repository, or a folder or a `.zip` from the person's computer. Either way the files are copied
 * into the place picked, scanned, and labeled with where they came from; a skill with any finding
 * stays off until someone who can edit the place turns it on. No marketplace.
 */

export type ImportWay = "github" | "upload";

interface Picked {
  zip?: File;
  files?: { path: string; file: File }[];
  label: string;
}

export function ImportDialog({
  open,
  onOpenChange,
  target,
  way: initialWay = "github",
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The place it starts on: where the Guide's Upload was pressed. */
  target?: SkillTarget | null;
  way?: ImportWay;
  onImported?: (result: SkillImport) => void;
}) {
  const { me, workspace } = useActiveWorkspace();
  const settle = useSkillsSettle(workspace.id);
  const settings = useQuery({ ...skillSettingsQuery(workspace.id), enabled: open });
  const places = useSkillPlaces();
  const [way, setWay] = useState<ImportWay>(initialWay);
  const [place, setPlace] = useState<SkillPlace | null>(null);
  const [repoText, setRepoText] = useState("");
  const [ref, setRef] = useState("");
  const [picked, setPicked] = useState<Picked | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SkillImport | null>(null);
  const placeLabel = useId();
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  // Each opening starts fresh, on the place it was opened from.
  const [openedAt, setOpenedAt] = useState(open);
  if (open !== openedAt) {
    setOpenedAt(open);
    if (open) {
      setWay(initialWay);
      setPlace(null);
      setRepoText("");
      setRef("");
      setPicked(null);
      setProblem(null);
      setResult(null);
    }
  }
  const chosen = place ?? defaultPlace(places, target ?? null);

  // The folder picker needs the non-standard attribute, which React doesn't type.
  useEffect(() => {
    folderInput.current?.setAttribute("webkitdirectory", "");
  });

  const githubOn = settings.data?.imports.github ?? true;
  const uploadOn = settings.data?.imports.upload ?? true;
  const wayOff = way === "github" ? !githubOn : !uploadOn;
  const repo = githubRepo(repoText);

  function pickFolder(list: FileList | null) {
    const files = [...(list ?? [])].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
    const check = checkFolderUpload(files.map((entry) => ({ path: entry.path, size: entry.file.size })));
    setResult(null);
    if (check.problem) {
      setPicked(null);
      setProblem(check.problem);
      return;
    }
    setProblem(null);
    setPicked({ files, label: check.skills.length === 1 ? check.skills[0]! : `${check.skills.length} skills` });
  }

  function pickZip(file: File | undefined) {
    setResult(null);
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) {
      setPicked(null);
      setProblem("Pick a .zip, or a folder with a SKILL.md.");
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      setPicked(null);
      setProblem("That .zip is over 50 MB. A skill can hold at most 5 MB.");
      return;
    }
    setProblem(null);
    setPicked({ zip: file, label: file.name });
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragging(false);
    const files = event.dataTransfer.files;
    if (files.length === 1 && /\.zip$/i.test(files[0]!.name)) return pickZip(files[0]);
    if (files.length > 0 && [...files].some((file) => file.webkitRelativePath)) return pickFolder(files);
    setProblem("Drop a .zip here, or choose a folder: dropped folders can't be read in every browser.");
  }

  async function run() {
    if (!chosen || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const client = skillsClient();
      const { importId } =
        way === "github"
          ? await client.importGithub(workspace.id, { ...chosen.target, repo: repo!, ref: ref.trim() || githubTree(repoText).ref, path: githubTree(repoText).path })
          : await client.upload(workspace.id, { ...chosen.target, zip: picked?.zip, files: picked?.files });
      let status = await client.importStatus(workspace.id, importId);
      for (let tries = 0; status.status === "running" && tries < 60; tries++) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        status = await client.importStatus(workspace.id, importId);
      }
      setResult(status);
      settle();
      onImported?.(status);
      if (status.status === "failed") setProblem(status.errors[0] ?? "That import didn't work.");
      else toast.success(importToast(status, chosen));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That import didn't work.");
    } finally {
      setBusy(false);
    }
  }

  const ready = !wayOff && Boolean(chosen) && (way === "github" ? Boolean(repo) : Boolean(picked));
  const label = way === "github" ? `From GitHub · ${repo ?? "owner/repository"}` : `Uploaded by ${me.user.name} · ${picked?.label ?? "a folder or .zip"}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-[544px]">
        <DialogHeader>
          <DialogTitle>Add a skill</DialogTitle>
          <DialogDescription>Copied into the place you pick, checked, and labeled with where it came from.</DialogDescription>
        </DialogHeader>

        <Tabs value={way} onValueChange={(value) => (value === "github" || value === "upload") && (setWay(value), setProblem(null), setResult(null))}>
          <TabsList aria-label="Add from">
            <TabsTrigger value="github">
              <HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
              From GitHub
            </TabsTrigger>
            <TabsTrigger value="upload">
              <HugeiconsIcon icon={Upload04Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
              Upload a folder or .zip
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {wayOff ? (
          <p className="rounded-lg bg-muted px-3 py-2.5 text-xs text-muted-foreground">
            {way === "github" ? "Imports from GitHub are off for this workspace." : "Uploads are off for this workspace."} Owners and admins can turn them on in Settings › Skills.
          </p>
        ) : way === "github" ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <HugeiconsIcon icon={Link01Icon} strokeWidth={1.75} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  autoFocus
                  aria-label="GitHub repository"
                  placeholder="github.com/acme-example/brand-skills"
                  value={repoText}
                  onChange={(event) => {
                    setRepoText(event.target.value);
                    setResult(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && ready) void run();
                  }}
                  className="pl-8"
                />
              </div>
              <Input aria-label="Branch, tag or commit" placeholder="main" value={ref} onChange={(event) => setRef(event.target.value)} className="w-24" />
            </div>
            <p className="text-xs text-muted-foreground">
              Every folder with a SKILL.md comes in. Private repositories work when you can read them through the workspace's GitHub app.
            </p>
          </div>
        ) : (
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cn(
              "flex items-center gap-4 rounded-lg border border-dashed px-4 py-3.5 transition-colors",
              dragging ? "border-primary bg-tint" : "border-border-focus",
            )}
          >
            <HugeiconsIcon icon={FolderUploadIcon} strokeWidth={1.5} aria-hidden className="size-6 shrink-0 text-muted-foreground" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-medium text-foreground">{picked ? picked.label : "Drop a .zip here"}</span>
              <span className="text-xs text-muted-foreground">A folder with a SKILL.md, or a .zip holding one or more. At most 50 files and 5 MB a skill.</span>
            </div>
            <div className="flex shrink-0 gap-1.5">
              <Button size="sm" variant="outline" onClick={() => folderInput.current?.click()}>
                Choose a folder
              </Button>
              <Button size="sm" variant="outline" onClick={() => zipInput.current?.click()}>
                Choose a .zip
              </Button>
            </div>
            <input ref={folderInput} type="file" multiple hidden onChange={(event) => pickFolder(event.target.files)} />
            <input ref={zipInput} type="file" accept=".zip,application/zip" hidden onChange={(event) => pickZip(event.target.files?.[0])} />
          </div>
        )}

        {result && result.status !== "failed" ? <ImportResult result={result} place={chosen} /> : null}
        {problem ? (
          <p role="alert" className="flex items-start gap-2 text-xs text-destructive">
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0" />
            {problem}
          </p>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <span id={placeLabel} className="text-xs font-medium text-foreground">
              Lives in
            </span>
            <PlacePicker places={places} value={chosen} onChange={setPlace} labelId={placeLabel} disabled={busy || Boolean(result)} />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground">Labeled as</span>
            <span className="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-md border border-border px-2 text-xs text-muted-foreground">
              <HugeiconsIcon icon={way === "github" ? GithubIcon : Upload04Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{label}</span>
            </span>
          </div>
        </div>

        <DialogFooter>
          <span className="mr-auto text-xs text-muted-foreground">{chosen?.rule}</span>
          {result && result.status !== "failed" ? (
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" shortcut="escape" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button shortcut="mod+enter" loading={busy} disabled={!ready} onClick={() => void run()}>
                {way === "github" ? "Import" : "Upload"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function importToast(result: SkillImport, place: SkillPlace): string {
  const count = result.skills.length;
  const where = place.target.scope === "personal" ? "your Private" : place.target.scope === "workspace" ? "How we work" : (place.team?.name ?? "the team folder");
  return `Added ${count} ${count === 1 ? "skill" : "skills"} to ${where}`;
}

/** What came in: each skill, the held ones flagged, and what the check did. */
function ImportResult({ result, place }: { result: SkillImport; place: SkillPlace | null }) {
  const held = result.skills.filter((skill) => skill.state === "held");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col overflow-clip rounded-lg border border-border">
        <div className="flex h-9 items-center gap-2 border-b border-border px-3">
          <SkillIcon className="size-3.5" />
          <span className="text-sm font-semibold text-foreground">
            Added {result.skills.length} {result.skills.length === 1 ? "skill" : "skills"}
          </span>
          <span className="ml-auto text-xs text-muted-foreground">Each folder with a SKILL.md</span>
        </div>
        {result.skills.map((skill) => (
          <div key={skill.id} className="flex min-h-9 items-center gap-3 px-3 py-1.5">
            <span className="w-40 shrink-0 truncate text-sm text-foreground">{skill.title}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{skill.description ?? "No description: agents won't list it."}</span>
            <StateChip skill={skill} />
          </div>
        ))}
      </div>
      <div className={cn("flex flex-col gap-1 rounded-lg px-3.5 py-3", held.length ? "bg-warning/6" : "bg-success/6")}>
        <span className={cn("flex items-center gap-2 text-sm font-semibold", held.length ? "text-warning" : "text-success")}>
          <HugeiconsIcon icon={held.length ? Alert02Icon : SecurityCheckIcon} strokeWidth={1.75} aria-hidden className="size-4" />
          Checked before anything is active
        </span>
        {held.length === 0 ? (
          <span className="pl-6 text-xs text-foreground">No hidden text, secrets, or commands that fetch and run. Scripts run in the sandbox, like every run.</span>
        ) : (
          held.map((skill) => (
            <span key={skill.id} className="pl-6 text-xs text-foreground">
              {skill.title}: {skill.scan.findings[0]?.message ?? "it needs a look"} It stays off until {place?.team ? `someone who can edit ${place.team.name}` : "you"} turns it on.
            </span>
          ))
        )}
      </div>
    </div>
  );
}
