import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileName } from "@otterflo/ui/components/file-name";
import { Segmented } from "@otterflo/ui/components/segmented";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useNow } from "@/features/chats/use-now";
import { useChangeChat } from "@/features/code/own-chat";
import type { PrivateFile } from "@/features/desktop/bridge";
import { PlainLines } from "@/features/diff";
import { FileIcon, FolderIcon } from "@/features/files/file-icon";
import { TryAgain } from "@/features/files/home/home-section";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { ApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";
import { Markdown } from "@/lib/markdown";
import { atTime, pageTime } from "@/lib/time";
import { branchesQuery, fileQuery, treeQuery } from "./api";
import { baseName, branchUrl, fileUrl, pathParts, plural } from "./format";
import { GithubNote } from "./github-note";
import { AddPrivateFiles } from "./private-files/add-dialog";
import { PrivateIcon, PrivateTag } from "./private-files/private-file";
import { usePrivateFiles } from "./private-files/use-private-files";
import { withPrivateFiles } from "./private-files/words";
import { BranchMenu, branchTarget, branchTitle } from "./repo-branches";
import { PlaceLink, type RepoPlace } from "./repo-place";
import type { RepoEntry, RepoMount } from "./types";

/*
 * A repository's code at one branch: a folder's files and its README, or one file. Everything here is only
 * read. Agents change it on branches of their own.
 */

const BOX = "min-w-0 overflow-clip rounded-[10px] border border-line-raised bg-card";
const LINK = "rounded-xs outline-none hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline";

export function RepoCode({ mount, place }: { mount: RepoMount; place: RepoPlace }) {
  const { branch, folder, file } = place;
  return (
    <section aria-label="Code" className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <BranchMenu mount={mount} current={branch} onPick={(to) => place.go({ branch: to })} />
        {folder || file ? <Where name={mount.name} path={file ?? folder} place={place} /> : null}
        {file ? null : <LastChange mount={mount} place={place} />}
      </div>
      <BranchLine mount={mount} branch={branch} />
      {file ? (
        <FileBox key={`${branch}:${file}`} mount={mount} branch={branch} path={file} />
      ) : (
        <Folder mount={mount} place={place} />
      )}
    </section>
  );
}

// --- where it is ------------------------------------------------------------------------------------------

/** acme-app / src / lib: every folder leads to itself. */
function Where({ name, path, place }: { name: string; path: string; place: RepoPlace }) {
  const parts = pathParts(path);
  return (
    <nav aria-label="In the repository" className="min-w-0 text-xs text-muted-foreground">
      <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
        {[name, ...parts].map((part, index) => (
          <li key={index} className="flex min-w-0 items-center gap-1.5">
            {index > 0 ? <span aria-hidden>/</span> : null}
            {index === parts.length ? (
              <span aria-current="page" className="min-w-0 wrap-anywhere text-foreground">
                {part}
              </span>
            ) : (
              <PlaceLink place={place} to={{ folder: parts.slice(0, index).join("/") }} className={cn(LINK, "min-w-0 text-left wrap-anywhere")}>
                {part}
              </PlaceLink>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** When something in this folder changed last, and who did it. What it was is in the tooltip. */
function LastChange({ mount, place }: { mount: RepoMount; place: RepoPlace }) {
  const { workspace } = useActiveWorkspace();
  const last = useQuery(treeQuery(workspace.id, mount.id, place.branch, place.folder)).data?.lastCommit;
  const now = new Date(useNow(60_000));
  if (!last) return null;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="ml-auto min-w-0 truncate text-xs text-muted-foreground @max-[560px]/page:ml-0" />}>
        Changed {atTime(last.date, now)} by {last.author}
      </TooltipTrigger>
      <TooltipContent>{last.message}</TooltipContent>
    </Tooltip>
  );
}

/** What a branch that isn't the main one is ahead with, and the way to its change. Nothing where neither is known. */
export function BranchLine({ mount, branch: name, className }: { mount: RepoMount; branch: string; className?: string }) {
  const { workspace } = useActiveWorkspace();
  const changeChat = useChangeChat();
  const base = mount.defaultBranch ?? "main";
  const branch = useQuery({ ...branchesQuery(workspace.id, mount.id), enabled: name !== base }).data?.find((each) => each.name === name);
  if (!branch || branch.default) return null;
  const target = branchTarget(branch, mount);
  if (!branch.ahead && !target) return null;
  return (
    <p className={cn("flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground", className)}>
      {branch.ahead ? (
        <span>
          {plural(branch.ahead, "commit")} ahead of {base}
        </span>
      ) : null}
      {branch.ahead && target ? <span aria-hidden>·</span> : null}
      {target ? (
        <Link {...target} search={changeChat(branch.chat?.id ?? null) as never} className={cn(LINK, "min-w-0 truncate")}>
          {branchTitle(branch)}
        </Link>
      ) : null}
    </p>
  );
}

// --- a folder ---------------------------------------------------------------------------------------------

function Folder({ mount, place }: { mount: RepoMount; place: RepoPlace }) {
  const { workspace } = useActiveWorkspace();
  const { branch, folder } = place;
  const tree = useQuery(treeQuery(workspace.id, mount.id, branch, folder));
  const minute = useNow(60_000);
  const now = useMemo(() => new Date(minute), [minute]);
  const here = usePrivateFiles(mount);
  const [adding, setAdding] = useState(false);
  const lines = withPrivateFiles(tree.data?.entries ?? [], here?.files ?? [], folder);
  const holdsPrivate = lines.some(({ kind }) => kind !== "entry");
  // A folder that holds only private files isn't one to git.
  const isOnlyPrivate = holdsPrivate && tree.error instanceof ApiError && tree.error.status === 404;
  if (!tree.data && !isOnlyPrivate) {
    if (tree.isPending) return <FilesLoading />;
    return <NotRead error={tree.error} words="The files didn't load." onRetry={() => void tree.refetch()} />;
  }
  const { entries, total } = tree.data ?? { entries: [], total: 0 };
  const more = (total ?? 0) - entries.length;
  // Without the last commits, as from GitHub's own reads, the names have the room.
  const dated = entries.some(({ lastCommit }) => lastCommit?.date);
  return (
    <>
      <ul aria-label={folder ? `Files in ${folder}` : "Files"} className={BOX}>
        {folder ? (
          <li className={ENTRY}>
            <PlaceLink place={place} to={{ folder: folder.slice(0, Math.max(0, folder.lastIndexOf("/"))) }} aria-label="The folder around it" className={cn(ENTRY_LINK, "text-muted-foreground")}>
              <FolderIcon className="size-4 shrink-0" />
              ..
            </PlaceLink>
          </li>
        ) : null}
        {lines.map((line) => {
          if (line.kind === "private") return <PrivateLine key={line.file.path} file={line.file} place={place} dated={dated} />;
          if (line.kind === "private-folder") {
            return (
              <li key={line.path} className={ENTRY}>
                <PlaceLink place={place} to={{ folder: line.path }} aria-label={line.name} className={ENTRY_LINK}>
                  <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 truncate text-foreground">{line.name}</span>
                  <span className="ml-auto flex shrink-0">
                    <PrivateTag />
                  </span>
                </PlaceLink>
              </li>
            );
          }
          const { entry } = line;
          return (
            <li key={entry.path} className={ENTRY}>
              <PlaceLink place={place} to={entry.kind === "file" ? { file: entry.path } : { folder: entry.path }} aria-label={entry.name} className={ENTRY_LINK}>
                {entry.kind === "folder" ? <FolderIcon className="size-4 shrink-0 text-muted-foreground" /> : <FileIcon name={entry.name} className="size-4 shrink-0 text-muted-foreground" />}
                <span className="flex min-w-0 flex-[2] items-center gap-2 text-sm text-foreground">
                  <span className="min-w-0 truncate">
                    <FileName name={entry.name} />
                  </span>
                  {entry.change ? <span className="shrink-0 text-[12px] text-muted-foreground">{changeWord(entry)}</span> : null}
                </span>
                {dated ? (
                  <span dir="auto" className="min-w-0 flex-[3] truncate text-[12px] text-muted-foreground @max-[560px]/page:hidden">
                    {entry.lastCommit?.message ?? ""}
                  </span>
                ) : null}
                {dated ? <span className="w-[84px] shrink-0 text-right text-[12px] whitespace-nowrap text-muted-foreground">{pageTime(entry.lastCommit?.date, now)}</span> : null}
              </PlaceLink>
            </li>
          );
        })}
        {lines.length === 0 ? <li className="flex h-9 items-center px-3.5 text-sm text-muted-foreground">Nothing in this folder.</li> : null}
        {here && !folder ? (
          <li className={ENTRY}>
            <button type="button" onClick={() => setAdding(true)} className={cn(ENTRY_LINK, "text-muted-foreground hover:text-foreground focus-visible:text-foreground")}>
              <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
              Add private files
            </button>
          </li>
        ) : null}
      </ul>
      {holdsPrivate ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          Private files stay on this computer. They never go to GitHub.
        </p>
      ) : null}
      {here ? <AddPrivateFiles mount={mount} here={here} open={adding} onClose={() => setAdding(false)} /> : null}
      {more > 0 ? <GithubNote message={`${plural(more, "more file")} in this folder.`} url={branchUrl(mount.repo, branch, folder)} linkLabel="See them on GitHub" /> : null}
      <Readme mount={mount} branch={branch} entries={entries} />
    </>
  );
}

/** A file only this computer has, where its name belongs among git's own. */
function PrivateLine({ file, place, dated }: { file: PrivateFile; place: RepoPlace; dated: boolean }) {
  return (
    <li className={ENTRY}>
      <PlaceLink place={place} to={{ file: file.path }} aria-label={`${baseName(file.path)}, private`} className={ENTRY_LINK}>
        <PrivateIcon className="shrink-0" />
        <span className={cn("min-w-0 flex-[2] truncate text-sm", file.missing ? "text-muted-foreground" : "text-foreground")}>
          <FileName name={baseName(file.path)} />
        </span>
        <span className={cn("min-w-0 truncate text-[12px] text-muted-foreground @max-[560px]/page:hidden", dated && "flex-[3]")}>{file.missing ? "Not on this computer anymore" : "Only on this computer"}</span>
        <span className={cn("flex shrink-0 justify-end", dated && "w-[84px]")}>
          <PrivateTag missing={file.missing} />
        </span>
      </PlaceLink>
    </li>
  );
}

const ENTRY = "border-b border-line-subtle last:border-b-0";
const ENTRY_LINK = "flex h-9 w-full min-w-0 items-center gap-2.5 px-3.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent";

/** How a file differs from the main branch. */
export const changeWord = ({ change }: Pick<RepoEntry, "change">): string | null => (change ? (change === "added" ? "new" : "edited") : null);

function FilesLoading() {
  return (
    <div aria-hidden className={BOX}>
      {[34, 22, 28, 40, 30].map((width) => (
        <div key={width} className={cn(ENTRY, "flex h-9 items-center gap-2.5 px-3.5")}>
          <Skeleton className="size-4 shrink-0" />
          <Skeleton className="h-2.5" style={{ width: `${width}%` }} />
        </div>
      ))}
    </div>
  );
}

/** Why there is nothing to see. What isn't at this branch doesn't come from asking again. */
function NotRead({ error, words, onRetry }: { error: unknown; words: string; onRetry: () => void }) {
  const text = failureText(error, words);
  if (error instanceof ApiError && error.status === 404) return <p className="flex min-h-9 items-center text-sm wrap-anywhere text-muted-foreground">{text}</p>;
  return <TryAgain onRetry={onRetry}>{text}</TryAgain>;
}

/** The README a folder shows: `README.md` first (any case), then `README`, `README.markdown`, `README.txt`. */
export function readmeOf(entries: readonly Pick<RepoEntry, "name" | "kind" | "path">[]): Pick<RepoEntry, "name" | "kind" | "path"> | null {
  const files = entries.filter((entry) => entry.kind === "file");
  for (const name of ["readme.md", "readme", "readme.markdown", "readme.txt"]) {
    const found = files.find((entry) => entry.name.toLowerCase() === name);
    if (found) return found;
  }
  return null;
}

/** The folder's README under its files. A folder without one, or whose README can't be read, shows only its files. */
function Readme({ mount, branch, entries }: { mount: RepoMount; branch: string; entries: readonly RepoEntry[] }) {
  const { workspace } = useActiveWorkspace();
  const entry = readmeOf(entries);
  const file = useQuery({ ...fileQuery(workspace.id, mount.id, branch, entry?.path ?? ""), enabled: Boolean(entry) });
  if (!entry || !file.data?.text) return null;
  return (
    <section aria-label={entry.name} className={cn(BOX, "mt-3")}>
      <FileHead name={entry.name} />
      <Words name={entry.name} text={file.data.text} />
      {file.data.truncated ? <Rest url={fileUrl(mount.repo, branch, entry.path)} /> : null}
    </section>
  );
}

// --- a file -----------------------------------------------------------------------------------------------

const FileHead = ({ name, children }: { name: string; children?: ReactNode }) => (
  <div className="flex min-h-10 min-w-0 items-center gap-2 border-b border-line-raised py-1 pr-2 pl-3.5">
    <FileIcon name={name} className="size-4 shrink-0 text-muted-foreground" />
    <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
      <FileName name={name} />
    </h2>
    {children}
  </div>
);

const isMarkdown = (name: string) => /\.(md|markdown)$/i.test(name);

/** Text to read, as on GitHub: Markdown with its headings and lists, anything else as it is. */
const Words = ({ name, text }: { name: string; text: string }) => (
  <div className="px-6 py-5 @max-[560px]/page:px-4">{isMarkdown(name) ? <Markdown text={text} reading /> : <pre className="font-mono text-code whitespace-pre-wrap text-foreground">{text}</pre>}</div>
);

const OnGithub = ({ url, children }: { url: string; children: string }) => (
  <a href={url} target="_blank" rel="noopener noreferrer" className="rounded-xs text-link outline-none hover:underline focus-visible:underline">
    {children}
  </a>
);

const Note = ({ children }: { children: ReactNode }) => <p className="flex min-h-9 flex-wrap items-center gap-x-1.5 px-3.5 py-2 text-sm text-muted-foreground">{children}</p>;

const Rest = ({ url }: { url: string }) => (
  <Note>
    The rest of this file is on GitHub. <OnGithub url={url}>Open it there</OnGithub>
  </Note>
);

/** Markdown is there to read first, and as it is written: how it shows, and what chooses that. */
export function useReading(mount: RepoMount, branch: string, path: string): { asText: boolean; choice: ReactNode } {
  const { workspace } = useActiveWorkspace();
  const text = useQuery(fileQuery(workspace.id, mount.id, branch, path)).data?.text;
  const [asCode, setAsCode] = useState(false);
  if (!isMarkdown(path) || !text) return { asText: false, choice: null };
  return {
    asText: !asCode,
    choice: (
      <Segmented
        label="How to show it"
        value={asCode ? "code" : "text"}
        onChange={(how) => setAsCode(how === "code")}
        items={[
          { value: "text", label: "Text" },
          { value: "code", label: "Code" },
        ]}
      />
    ),
  };
}

function FileBox({ mount, branch, path }: { mount: RepoMount; branch: string; path: string }) {
  const { asText, choice } = useReading(mount, branch, path);
  return (
    <div className={BOX}>
      <FileHead name={baseName(path)}>{choice}</FileHead>
      <RepoFileText mount={mount} branch={branch} path={path} asText={asText} boxed />
    </div>
  );
}

/** One file at a branch: its text, or its lines with an edge in green at the ones the branch added. */
export function RepoFileText({ mount, branch, path, asText, boxed = false }: { mount: RepoMount; branch: string; path: string; asText: boolean; /** Lines wider than its box scroll inside it. */ boxed?: boolean }) {
  const { workspace } = useActiveWorkspace();
  const file = useQuery(fileQuery(workspace.id, mount.id, branch, path));
  const url = fileUrl(mount.repo, branch, path);
  if (file.isPending) {
    return (
      <div aria-hidden className="flex flex-col gap-2.5 px-3.5 py-3">
        {[60, 48, 30, 72, 64, 40].map((width) => (
          <Skeleton key={width} className="h-2.5" style={{ width: `${width}%` }} />
        ))}
      </div>
    );
  }
  if (!file.data) {
    return (
      <div className="px-3.5">
        <NotRead error={file.error} words="This file didn't load." onRetry={() => void file.refetch()} />
      </div>
    );
  }
  const { text, addedLines, truncated } = file.data;
  if (text == null) {
    return (
      <Note>
        This file isn't text, so it shows on GitHub only. <OnGithub url={url}>Open it there</OnGithub>
      </Note>
    );
  }
  if (text === "") return <Note>This file is empty.</Note>;
  return (
    <>
      {asText ? (
        <Words name={path} text={text} />
      ) : (
        <div className={cn("py-1.5", boxed && "overflow-x-auto overflow-y-hidden")}>
          <PlainLines label={`${path} on ${branch}`} path={path} text={text} added={addedLines} />
        </div>
      )}
      {truncated ? <Rest url={url} /> : null}
    </>
  );
}
