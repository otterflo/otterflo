import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ListRow } from "@otterflo/ui/components/list-row";
import { Segmented } from "@otterflo/ui/components/segmented";
import { toast } from "@otterflo/ui/components/sonner";
import { FolderUploadIcon, HugeiconsIcon, SecurityCheckIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { canManageWorkspace } from "@/features/settings/permissions";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { composing } from "@/lib/composing";
import { failureText } from "@/lib/http/failure-text";
import { at } from "@/lib/links";
import { skillSettingsQuery, skillsClient, useSkillsSettle } from "./api";
import { type DropLike, type DroppedFile, readDrop } from "./dropped";
import { skillTarget, whenLine } from "./model";
import { checkFolderUpload, checkZip, defaultPlace, githubRepo, githubTree, skillFiles, type SkillPlace } from "./places";
import { PlacePicker, StateTag, useSkillPlaces } from "./skill-bits";
import type { SkillImport, SkillTarget } from "./types";
import { waitForImport } from "./wait-for-import";

/*
 * Skills from outside (contracts/skills.md, "Imports"): out of a GitHub repository, or a folder or a
 * `.zip` from the person's computer. Either way the files are copied into the place picked and checked;
 * a skill with any finding stays off until someone who can edit the place turns it on.
 */

export type ImportWay = "github" | "upload";

interface Picked {
  zip?: File;
  files?: DroppedFile[];
  /** What it is, for the box it was dropped on. */
  label: string;
}

interface ImportProps {
  open: boolean;
  onClose: () => void;
  /** The place it starts on: where the Guide's Upload was pressed. */
  target?: SkillTarget | null;
  way?: ImportWay;
  onImported?: (result: SkillImport) => void;
}

export function ImportDialog({ open, onOpenChange, ...rest }: { onOpenChange: (open: boolean) => void } & Omit<ImportProps, "onClose">) {
  // Each opening starts fresh. While it closes, the window still says what it said.
  const [opening, setOpening] = useState({ open, times: 0 });
  if (open !== opening.open) setOpening({ open, times: opening.times + (open ? 1 : 0) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ImportWindow key={opening.times} open={open} onClose={() => onOpenChange(false)} {...rest} />
    </Dialog>
  );
}

function ImportWindow({ open, onClose, target, way: startsWith = "github", onImported }: ImportProps) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const settle = useSkillsSettle(workspace.id);
  const settings = useQuery(skillSettingsQuery(workspace.id));
  const places = useSkillPlaces();
  const [pickedWay, setWay] = useState<ImportWay | null>(null);
  const [pickedPlace, setPlace] = useState<SkillPlace | null>(null);
  const [repoText, setRepoText] = useState("");
  const [branch, setBranch] = useState("");
  const [picked, setPicked] = useState<Picked | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SkillImport | null>(null);
  const [dragging, setDragging] = useState(false);
  const id = useId();
  // An import goes on after its window was closed. It then says in a message how it ended.
  const onScreen = useRef(open);
  useEffect(() => {
    onScreen.current = open;
    return () => {
      onScreen.current = false;
    };
  }, [open]);

  const place = pickedPlace ?? defaultPlace(places, target ?? null);
  const { imports } = settings.data ?? {};
  // A way that is off isn't the one it starts on, while the other is there.
  const other = startsWith === "github" ? "upload" : "github";
  const way = pickedWay ?? (imports && !imports[startsWith] && imports[other] ? other : startsWith);
  const isOff = imports ? !imports[way] : false;
  const repo = githubRepo(repoText);
  const ready = Boolean(place) && !isOff && !busy && (way === "github" ? repo !== null : picked !== null);

  const pick = (files: readonly DroppedFile[]) => {
    const sized = files.map(({ path, file }) => ({ path, size: file.size, file }));
    const check = checkFolderUpload(sized);
    setProblem(check.problem);
    setPicked(check.problem ? null : { files: skillFiles(sized), label: check.skills.length === 1 ? check.skills[0]! : `${check.skills.length.toLocaleString("en-US")} skills` });
  };
  const pickZip = (file: File) => {
    const wrong = checkZip(file);
    setProblem(wrong);
    setPicked(wrong ? null : { zip: file, label: file.name });
  };
  const drop = async (data: DropLike) => {
    setDragging(false);
    if (busy) return;
    // It must read the drop before it does anything else.
    const reading = readDrop(data);
    setWay("upload");
    try {
      const files = await reading;
      if (files.length === 1 && !/(^|\/)skill\.md$/i.test(files[0]!.path)) pickZip(files[0]!.file);
      else if (files.length) pick(files);
    } catch (error) {
      setPicked(null);
      setProblem(failureText(error, "That couldn't be read. Choose the folder instead."));
    }
  };

  // Said when the field is left or sent, not while someone still types in it.
  const checkRepo = () => {
    if (repoText.trim() && !repo) setProblem("That isn't a repository on GitHub. Paste its address, such as github.com/acme-example/brand-skills.");
  };

  const send = async () => {
    if (way === "github") checkRepo();
    if (!ready || !place) return;
    setBusy(true);
    setProblem(null);
    const fail = (words: string) => (onScreen.current ? setProblem(words) : toast.error("Couldn't import the skills", { description: words }));
    try {
      const client = skillsClient();
      const from = githubTree(repoText);
      const { importId } =
        way === "github"
          ? await client.importGithub(workspace.id, { ...place.target, repo: repo!, ref: branch.trim() || from.ref, path: from.path })
          : await client.upload(workspace.id, { ...place.target, zip: picked?.zip, files: picked?.files });
      const ended = await waitForImport(() => client.importStatus(workspace.id, importId));
      settle();
      if (!ended) fail("This takes longer than usual. What came in is under Skills.");
      else if (ended.status === "failed") fail(ended.errors[0] ?? "That import didn't work.");
      else {
        onImported?.(ended);
        const [only, more] = ended.skills;
        if (onScreen.current) setResult(ended);
        else
          toast.success(importedLine(ended, place), {
            description: checkedLine(ended),
            ...(only && !more ? { action: { label: "Open", onClick: () => void navigate(skillTarget(only)) } } : {}),
          });
      }
    } catch (error) {
      fail(failureText(error, "That import didn't work."));
    } finally {
      setBusy(false);
    }
  };

  // Beside what it is about: the address, or what was picked.
  const wrong = problem ? <FieldError className="wrap-anywhere">{problem}</FieldError> : null;

  return (
    <DialogContent
      className="sm:max-w-[540px]"
      onDragOver={(event) => {
        if (result || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        if (result || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        void drop(event.dataTransfer);
      }}
    >
      {result ? (
        <Imported result={result} place={place} onClose={onClose} />
      ) : (
        <>
          <DialogHeader>
            <DialogTitle>Import a skill</DialogTitle>
            <DialogDescription>It is copied into the place you pick, and checked before agents get it.</DialogDescription>
          </DialogHeader>

          <Segmented
            label="Import from"
            value={way}
            onChange={(next) => {
              setWay(next);
              setProblem(null);
            }}
            items={[
              { value: "github", label: "GitHub", disabled: busy },
              { value: "upload", label: "A folder or .zip", disabled: busy },
            ]}
          />

          {isOff ? (
            <WayOff way={way} onLeave={onClose} />
          ) : way === "github" ? (
            <Field>
              <div className="grid grid-cols-[minmax(0,1fr)_8.5rem] gap-x-3 gap-y-2">
                <FieldLabel htmlFor={`${id}-repo`}>Repository</FieldLabel>
                <FieldLabel htmlFor={`${id}-branch`}>Branch or tag</FieldLabel>
                <Input
                  id={`${id}-repo`}
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="github.com/acme-example/brand-skills"
                  value={repoText}
                  disabled={busy}
                  onChange={(event) => {
                    setRepoText(event.target.value);
                    setProblem(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !composing(event.nativeEvent)) void send();
                  }}
                  onBlur={checkRepo}
                />
                <Input
                  id={`${id}-branch`}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={githubTree(repoText).ref ?? "The main one"}
                  value={branch}
                  disabled={busy}
                  onChange={(event) => setBranch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !composing(event.nativeEvent)) void send();
                  }}
                />
              </div>
              <FieldDescription>Every folder in it with a SKILL.md comes in. A private repository works when you can read it through the workspace's GitHub app.</FieldDescription>
              {wrong}
            </Field>
          ) : (
            <Field>
              <UploadBox picked={picked} dragging={dragging} disabled={busy} onFolder={pick} onZip={pickZip} />
              {wrong}
            </Field>
          )}

          <Field>
            <FieldLabel id={`${id}-place`}>Lives in</FieldLabel>
            <PlacePicker places={places} value={place} onChange={setPlace} labelId={`${id}-place`} disabled={busy} />
            {place ? <FieldDescription>{place.hint}</FieldDescription> : null}
          </Field>

          <DialogFooter>
            <DialogClose render={<Button variant="outline" shortcut="escape" />}>{busy ? "Close" : "Cancel"}</DialogClose>
            <Button shortcut="mod+enter" loading={busy} disabled={!ready && !busy} onClick={() => void send()}>
              {busy ? "Importing" : "Import"}
            </Button>
          </DialogFooter>
        </>
      )}
    </DialogContent>
  );
}

/** Where a folder or a .zip is dropped, or picked. The whole window takes a drop; this says so. */
function UploadBox({ picked, dragging, disabled, onFolder, onZip }: { picked: Picked | null; dragging: boolean; disabled: boolean; onFolder: (files: DroppedFile[]) => void; onZip: (file: File) => void }) {
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  // Choosing a folder needs an attribute that isn't in the standard, and that React doesn't know.
  useEffect(() => folderInput.current?.setAttribute("webkitdirectory", ""), []);
  return (
    <div className={cn("flex items-start gap-3.5 rounded-xl border border-dashed px-4 py-4 transition-colors", dragging ? "border-link bg-tint" : "border-border-focus")}>
      {picked ? <ColorIcon name={picked.zip ? "zip" : ROLE_DRAWINGS.skill} size={28} /> : <HugeiconsIcon icon={FolderUploadIcon} strokeWidth={1.5} aria-hidden className="mx-0.5 size-6 shrink-0 text-muted-foreground" />}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span aria-live="polite" className="text-sm font-medium wrap-anywhere text-foreground">
          {picked ? picked.label : "Drop a folder or a .zip here"}
        </span>
        <span className="text-xs text-muted-foreground">{picked ? "Drop or choose another one to replace it." : "With a SKILL.md in it. Up to 50 files and 5 MB a skill."}</span>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => folderInput.current?.click()}>
            Choose a folder
          </Button>
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => zipInput.current?.click()}>
            Choose a .zip
          </Button>
        </div>
      </div>
      <input
        ref={folderInput}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          onFolder(Array.from(event.target.files ?? []).map((file) => ({ path: file.webkitRelativePath || file.name, file })));
          event.target.value = "";
        }}
      />
      <input
        ref={zipInput}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onZip(file);
          event.target.value = "";
        }}
      />
    </div>
  );
}

function WayOff({ way, onLeave }: { way: ImportWay; onLeave: () => void }) {
  const { workspace } = useActiveWorkspace();
  return (
    <p className="text-sm text-muted-foreground">
      {way === "github" ? "Imports from GitHub are off for this workspace." : "Uploads are off for this workspace."}{" "}
      {canManageWorkspace(workspace.role) ? (
        <>
          Turn them on in{" "}
          <Link {...at.settings("skills")} onClick={onLeave} className="rounded-sm whitespace-nowrap text-link outline-none hover:underline focus-visible:underline">
            Settings › Skills
          </Link>
          .
        </>
      ) : (
        "Owners and admins can turn them on."
      )}
    </p>
  );
}

/** "Added 2 skills to Fernway", "Added 1 skill to your Private", "Added 3 skills for everyone". */
export function importedLine(result: Pick<SkillImport, "skills">, place: SkillPlace | null): string {
  const what = `Added ${result.skills.length.toLocaleString("en-US")} ${result.skills.length === 1 ? "skill" : "skills"}`;
  if (!place) return what;
  if (place.target.scope === "workspace") return `${what} for everyone`;
  return `${what} to ${place.target.scope === "personal" ? "your Private" : (place.team?.name ?? "the team folder")}`;
}

/** Whether agents have what came in, or someone has to look at it first. */
export function checkedLine({ skills }: Pick<SkillImport, "skills">): string {
  const held = skills.filter((skill) => skill.state === "held").length;
  if (!held) return skills.length === 1 ? "Agents can use it now." : "Agents can use them now.";
  if (skills.length === 1) return "The check found something. Agents get it once someone has looked at it and turned it on.";
  return `The check found something in ${held === skills.length ? "all" : held.toLocaleString("en-US")} of them. Agents get ${held === 1 ? "that one" : "those"} once someone has looked at ${held === 1 ? "it and turned it" : "them and turned them"} on.`;
}

/** What came in, each a link to it, what the check found, and what didn't come in. */
function Imported({ result, place, onClose }: { result: SkillImport; place: SkillPlace | null; onClose: () => void }) {
  const held = result.skills.filter((skill) => skill.state === "held");
  return (
    <>
      <DialogHeader>
        <DialogTitle>{importedLine(result, place)}</DialogTitle>
        <DialogDescription>{checkedLine(result)}</DialogDescription>
      </DialogHeader>
      <ul role="list" className="-my-1 max-h-[min(340px,40dvh)] overflow-y-auto">
        {result.skills.map((skill) => (
          <li key={skill.id}>
            <ListRow title={skill.title} picture={<ColorIcon name={ROLE_DRAWINGS.skill} size={22} />} note={whenLine(skill.description) || null} tags={<StateTag skill={skill} />} render={<Link {...skillTarget(skill)} onClick={onClose} />} />
          </li>
        ))}
      </ul>
      {held.length ? (
        held.map((skill) => (
          <Found key={skill.id}>
            {result.skills.length > 1 ? `${skill.title}: ` : null}
            {skill.scan.findings.find((finding) => finding.severity === "held")?.message ?? skill.scan.findings[0]?.message ?? "It needs a look."}
          </Found>
        ))
      ) : (
        <Found>No hidden text, secrets, or commands that fetch and run. Scripts run in the sandbox, like every run.</Found>
      )}
      {result.errors.length ? (
        <FieldError className="wrap-anywhere">
          {result.errors.slice(0, 5).map((words) => (
            <span key={words} className="block">
              {words}
            </span>
          ))}
          {result.errors.length > 5 ? <span className="block">And {(result.errors.length - 5).toLocaleString("en-US")} more didn't come in.</span> : null}
        </FieldError>
      ) : null}
      <DialogFooter>
        <DialogClose render={<Button shortcut="mod+enter" />}>Done</DialogClose>
      </DialogFooter>
    </>
  );
}

function Found({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground">
      <HugeiconsIcon icon={SecurityCheckIcon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  );
}
