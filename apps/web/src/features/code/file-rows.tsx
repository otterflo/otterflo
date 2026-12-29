import { memo, useCallback, useMemo, useState } from "react";
import { FileName } from "@otterflo/ui/components/file-name";
import { FoldRow } from "@otterflo/ui/components/fold-row";
import { OpenRow } from "@otterflo/ui/components/open-row";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { ChangeTags, changeTags } from "@/features/changes/change-tags";
import { FileDiff, type DiffAnchor, type DiffAnnotation, type DiffFile, type LoadContext } from "@/features/diff";
import { count } from "@/features/diff/model";
import { plural } from "@/features/github/pull/format";
import { textAt } from "./change-parts";
import { fileWords, firstWithCode, inReadingOrder } from "./change-view";
import { LinkWords, type LinkTo } from "./link-words";
import { usePart, usePointing } from "./pointing";

/** This many rows at first: 300 files don't have to be there before somebody asks for them. */
const FIRST_ROWS = 20;
/** Up to this many the code opens in place. More are read in the review page. */
export const OPENS_IN_PLACE = 20;
/** A file somebody opens shows this much of its lines, then "300 more lines". */
const LINES = 200;
/** The one that More detail opens by itself. */
const FEW_LINES = 9;

export interface FileRowsProps {
  files: readonly DiffFile[];
  /** Files GitHub has and didn't send. */
  moreFiles?: number;
  /** What changed in a file, in plain words, by its path. */
  words?: Readonly<Record<string, string>> | null;
  /** More detail: the first file with code to read is open, with a few of its lines. */
  detailed?: boolean;
  /** What people wrote on lines. */
  annotations?: readonly DiffAnnotation[];
  /** Comments that nobody has answered with Resolve, by path. */
  comments?: Readonly<Record<string, number>>;
  onAddComment?: (anchor: DiffAnchor) => void;
  loadContext?: LoadContext;
  loadFile?: (file: DiffFile) => Promise<DiffFile>;
  /** The page that has every file one after the other. */
  reviewLink?: LinkTo;
}

/**
 * What changed: a row for each file, which opens its code in place. "See the code" opens all of them, or
 * leads to the review page when they are too many for that.
 */
export function FileRows({ files: given, moreFiles = 0, words = null, detailed = false, annotations = NONE, comments, onAddComment, loadContext, loadFile, reviewLink }: FileRowsProps) {
  const files = useMemo(() => inReadingOrder(given), [given]);
  const [opened, setOpened] = useState<Readonly<Record<string, boolean>>>({});
  const [all, setAll] = useState(false);
  const first = useMemo(() => (detailed ? (firstWithCode(files)?.path ?? null) : null), [detailed, files]);
  const isOpen = (path: string) => opened[path] ?? path === first;
  const toggle = useCallback((path: string, open: boolean) => setOpened((before) => ({ ...before, [path]: open })), []);

  const every = files.length > 0 && files.every((file) => isOpen(file.path));
  const shown = all ? files : files.slice(0, FIRST_ROWS);
  const left = files.length - shown.length;
  const byFile = useMemo(() => {
    const map = new Map<string, DiffAnnotation[]>();
    for (const annotation of annotations) map.set(annotation.anchor.path, [...(map.get(annotation.anchor.path) ?? []), annotation]);
    return map;
  }, [annotations]);

  if (files.length === 0 && moreFiles === 0) return <p className="px-1 text-sm text-muted-foreground">No file is different from what is there already.</p>;
  const word = detailed ? (every ? "Close all" : "Open all") : every ? "Hide the code" : "See the code";
  return (
    <section aria-label="What changed" className="flex min-w-0 flex-col">
      <SectionTitle
        className="px-1"
        action={
          files.length > OPENS_IN_PLACE ? (
            <LinkWords to={reviewLink} className="text-sm text-link!">
              See the code
            </LinkWords>
          ) : (
            <button
              type="button"
              onClick={() => setOpened(Object.fromEntries(files.map((file) => [file.path, !every])))}
              className="rounded-sm text-sm text-link! outline-none hover:underline focus-visible:underline"
            >
              {word}
            </button>
          )
        }
      >
        What changed
      </SectionTitle>
      {shown.map((file) => (
        <FileRow
          key={file.path}
          file={file}
          words={words}
          open={isOpen(file.path)}
          lines={opened[file.path] === undefined && file.path === first ? FEW_LINES : LINES}
          onToggle={toggle}
          annotations={byFile.get(file.path) ?? NONE}
          comments={comments?.[file.path] ?? 0}
          onAddComment={onAddComment}
          loadContext={loadContext}
          loadFile={loadFile}
        />
      ))}
      {left > 0 ? <FoldRow label={`Show ${count(left)} more`} open={false} onToggle={() => setAll(true)} /> : null}
      {moreFiles > 0 && left === 0 ? <p className="px-1 py-3 text-xs text-muted-foreground">{plural(moreFiles, "more file")} on GitHub, not shown here.</p> : null}
    </section>
  );
}

const NONE: readonly DiffAnnotation[] = [];

const FileRow = memo(function FileRow({
  file,
  words,
  open,
  lines,
  onToggle,
  annotations,
  comments,
  onAddComment,
  loadContext,
  loadFile,
}: {
  file: DiffFile;
  words: FileRowsProps["words"];
  open: boolean;
  lines: number;
  onToggle: (path: string, open: boolean) => void;
  annotations: readonly DiffAnnotation[];
  comments: number;
  onAddComment?: (anchor: DiffAnchor) => void;
  loadContext?: LoadContext;
  loadFile?: FileRowsProps["loadFile"];
}) {
  const { part, point, here } = usePointing();
  const { pointed, onAsk, here: atFile } = usePart({ kind: "file", path: file.path });
  const anchor = part?.kind === "line" && part.anchor.path === file.path ? part.anchor : null;
  const { title, note } = fileWords(file, words);
  const askAt = useCallback((at: DiffAnchor) => point({ kind: "line", anchor: at, text: textAt(file, at) }), [file, point]);
  const under = useMemo<readonly DiffAnnotation[]>(() => (anchor && here ? [...annotations, { id: "ask", anchor, render: () => here }] : annotations), [annotations, anchor, here]);
  return (
    <>
      <OpenRow
        title={title}
        file={file.path.endsWith(title)}
        note={[...note.map((fact, index) => (index === 0 ? <FileName key={fact} name={fact} /> : fact)), ...(comments > 0 ? [plural(comments, "comment")] : [])]}
        tags={<ChangeTags tags={changeTags({ changes: { added: file.additions, removed: file.deletions, files: 0 } })} />}
        open={open}
        onToggle={() => onToggle(file.path, !open)}
        pointed={pointed}
        onAsk={onAsk}
        data-file={file.path}
        aria-label={title === file.path ? undefined : `${title}, ${file.path}`}
      >
        <FileDiff file={file} lines={lines} annotations={under} pointed={anchor} onAsk={askAt} onAddComment={onAddComment} loadContext={loadContext} loadFile={loadFile} />
      </OpenRow>
      {atFile ? <div className="py-3">{atFile}</div> : null}
    </>
  );
});
