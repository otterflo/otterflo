import { keepPreviousData, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { DiffFile } from "@otterflo/diff";
import { Button } from "@otterflo/ui/components/button";
import { ChangePicture } from "@otterflo/ui/components/change-picture";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { cn } from "@otterflo/ui/lib/utils";
import { ifReadable } from "@/features/changes/if-readable";
import { openSheet, type Sheet } from "@/features/changes/sheet-match";
import type { Picture } from "@/features/changes/picture-of";
import { taskPicture, textPicture } from "@/features/changes/picture-text";
import { FileDiff } from "@/features/diff";
import { splitTaskText } from "@/features/tasks/task-text";
import { lazyPart } from "@/lib/lazy-part";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import type { Version } from "@/lib/storage/types";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import type { TreeNode } from "@/lib/tree/tree-state";
import { fileBlobQuery, fileTextQuery, sheetRowsQuery, useObjectUrl } from "../../content";
import { MAX_EDITABLE_BYTES, MAX_TABLE_BYTES } from "../../file-kinds";
import { blobPreview } from "../../preview";
import { useFileActions } from "../../use-file-actions";
import { FileCard, PdfPreview } from "../media-views";
import { CodeView } from "../text-views";
import { linesChange } from "./lines-change";
import { sheetChange, wholeSheet } from "./sheet-change";
import { SheetChangeView } from "./sheet-change-view";
import { useNameOf } from "./use-version-words";
import { kindOf, type FileChange } from "./versions";

const PageChangeView = lazyPart(() => import("./page-change-view"));

/** From here on a page is shown as it is written: drawing two of them would take too long. */
const MOST_PAGE_BYTES = 1024 * 1024;

/**
 * What a change did to a file, whole, in the way that kind of file is looked at: a page as the page, a
 * sheet as rows, text and code as lines, pictures beside each other. It scrolls by itself. Another
 * change is another one of these (its `key`); the same change going on is read again in place.
 */
export function ChangeView({ node, change }: { node: TreeNode; change: FileChange }) {
  const { newest, before } = change;
  const kind = kindOf(node, newest);
  const size = Math.max(newest.size, before?.size ?? 0);
  if (kind === "markdown" || kind === "text") {
    if (size > MAX_EDITABLE_BYTES) return <Card node={node} version={newest} note="Too much text to show here" />;
    return <Text node={node} change={change} isPage={kind === "markdown" && size <= MOST_PAGE_BYTES} />;
  }
  if (kind === "csv" || kind === "tsv" || kind === "xlsx") {
    if (size > MAX_TABLE_BYTES) return <Card node={node} version={newest} note="Too many rows to show here" />;
    return <Rows node={node} change={change} kind={kind} />;
  }
  if (kind === "image") return <Pictures node={node} change={change} />;
  if (kind === "pdf") return <Pdf node={node} version={newest} />;
  return <Card node={node} version={newest} />;
}

/** Only a page is as narrow as its text. Rows, lines and pictures take the room there is. */
export const isWide = (node: TreeNode, { newest }: FileChange) => kindOf(node, newest) !== "markdown";

/** The column under a change's head: its colors are as wide as the head, and its text stands 8 in, where the page has it. */
export const CHANGE_COLUMN = "mx-auto w-full max-w-[816px] px-6 @min-[600px]/change:px-10";

const Scroller = ({ wide = false, children }: { wide?: boolean; children: ReactNode }) => (
  <div className="min-h-0 flex-1 overflow-y-auto">
    <div className={cn(CHANGE_COLUMN, wide && "max-w-none", "pt-3 pb-24")}>{children}</div>
  </div>
);

// Reading -----------------------------------------------------------------------------------------

/** Both versions, once they are read. `before` is null when the file was made here, or that one can't be read. */
function useSides<Content>(name: string, { newest, before }: FileChange, read: (storage: StorageClient, version: number) => Promise<Content>) {
  const { workspace } = useActiveWorkspace();
  const storage = useWorkspaceStorage()?.storage ?? null;
  return useQuery({
    queryKey: ["files", workspace.id, newest.nodeId, "change", name, before?.version ?? null, newest.version] as const,
    queryFn: async () => {
      const [was, is] = await Promise.all([before && ifReadable(read(storage!, before.version)), read(storage!, newest.version)]);
      return { before: was, after: is };
    },
    enabled: storage !== null,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    structuralSharing: false,
    placeholderData: keepPreviousData,
  });
}

function Read<Content>({ query, children }: { query: UseQueryResult<Content>; children: (content: Content) => ReactNode }) {
  if (query.data !== undefined) return children(query.data);
  if (!query.isError) return <ChangeSkeleton />;
  return (
    <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3.5 px-6 pb-16 text-center text-sm text-muted-foreground">
      Couldn't load this change.
      <Button variant="outline" loading={query.isFetching} onClick={() => void query.refetch()}>
        Try again
      </Button>
    </div>
  );
}

function ChangeSkeleton() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 200);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Scroller>
      <div aria-busy="true" aria-label="Loading" className={cn("flex flex-col gap-4 px-2 pt-2", !slow && "invisible")}>
        <Skeleton className="h-3.5 w-3/5" />
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-11/12" />
        <Skeleton className="h-3.5 w-2/5" />
      </div>
    </Scroller>
  );
}

// Pages, text and code ----------------------------------------------------------------------------

function Text({ node, change, isPage }: { node: TreeNode; change: FileChange; isPage: boolean }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const query = useSides("text", change, (storage, version) => queryClient.fetchQuery(fileTextQuery(storage, workspace.id, node.id, version)).then(({ text }) => text));
  return (
    <Read query={query}>
      {(texts) =>
        isPage ? (
          <Page node={node} change={change} {...texts} />
        ) : texts.before === null ? (
          <CodeView text={texts.after} />
        ) : (
          <Scroller wide>
            <Lines before={texts.before} after={texts.after} path={change.change.path} />
          </Scroller>
        )
      }
    </Read>
  );
}

interface Texts {
  before: string | null;
  after: string;
}

function Page({ node, change, before, after }: Texts & { node: TreeNode; change: FileChange }) {
  const { path } = change.change;
  const nameOf = useNameOf(path);
  const parts = useMemo(() => {
    const [was, is] = [before === null ? null : splitTaskText(before), splitTaskText(after)];
    return { before: was && was.body, after: is.body, fields: was && was.head !== is.head ? { before: was.head, after: is.head } : null };
  }, [before, after]);
  const fields = useMemo(() => parts.fields && (nameOf ? taskPicture(parts.fields.before, parts.fields.after, nameOf) : textPicture(parts.fields.before, parts.fields.after)), [parts, nameOf]);
  const written = before !== null && <Lines before={before} after={after} path={path} note="It reads the same as before. Only how it is written changed." />;
  return (
    <Scroller>
      {fields ? <Fields picture={fields} isTask={nameOf !== null} /> : null}
      {parts.before === null && !parts.after.trim() ? (
        <p className="px-2 pt-1 text-sm text-muted-foreground">There was no text in it yet.</p>
      ) : (
        <Suspense fallback={null}>
          <PageChangeView node={node} before={parts.before} after={parts.after} label={`${node.name}, ${change.title}`} unseen={fields ? null : written} />
        </Suspense>
      )}
    </Scroller>
  );
}

/** What a page's file says about it, over its text. */
function Fields({ picture, isTask }: { picture: Picture; isTask: boolean }) {
  return (
    <div className="mb-4 px-2">
      {isTask ? null : <p className="mb-1.5 text-sm text-muted-foreground">Properties</p>}
      <ChangePicture {...picture} />
    </div>
  );
}

function Lines({ before, after, path, note = "It reads the same as before. Only how its lines end changed." }: { before: string; after: string; path: string; note?: string }) {
  const change = useMemo(() => linesChange(before, after, path), [before, after, path]);
  const loadContext = useCallback((_file: DiffFile, _side: "LEFT" | "RIGHT", from: number, to: number) => Promise.resolve(change?.lines.slice(from - 1, to) ?? []), [change]);
  if (!change) return <p className="px-2 pt-1 text-sm text-muted-foreground">{note}</p>;
  return <FileDiff file={change.file} colored loadContext={loadContext} />;
}

// Sheets ------------------------------------------------------------------------------------------

function Rows({ node, change, kind }: { node: TreeNode; change: FileChange; kind: "csv" | "tsv" | "xlsx" }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const query = useSides("rows", change, async (storage, version): Promise<Sheet> => {
    if (kind === "xlsx") {
      const rows = await queryClient.fetchQuery(sheetRowsQuery(storage, workspace.id, node.id, version, kind));
      return { mark: "", rows: rows.map((cells) => ({ cells, quoted: [], raw: "", ending: "" })), width: rows.reduce((most, row) => Math.max(most, row.length), 0) };
    }
    const { text } = await queryClient.fetchQuery(fileTextQuery(storage, workspace.id, node.id, version));
    return openSheet(text, kind === "tsv" ? "\t" : ",");
  });
  return <Read query={query}>{({ before, after }) => <ChangedSheet before={before} after={after} label={`${node.name}, ${change.title}`} />}</Read>;
}

function ChangedSheet({ before, after, label }: { before: Sheet | null; after: Sheet; label: string }) {
  const change = useMemo(() => (before ? sheetChange(before, after) : wholeSheet(after)), [before, after]);
  return (
    <Scroller wide>
      {change === null || (change.head === null && change.rows.length === 0) ? (
        <p className="px-2 pt-1 text-sm text-muted-foreground">{change ? "This sheet is empty." : "It reads the same as before. Only how it is written changed."}</p>
      ) : (
        <SheetChangeView change={change} label={label} />
      )}
    </Scroller>
  );
}

// Everything else ---------------------------------------------------------------------------------

function Pictures({ node, change }: { node: TreeNode; change: FileChange }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const query = useSides("picture", change, async (storage, version) => {
    const preview = blobPreview(node.name, await queryClient.fetchQuery(fileBlobQuery(storage, workspace.id, node.id, version)));
    return preview.kind === "image" ? preview.blob : null;
  });
  return (
    <Read query={query}>
      {({ before, after }) =>
        after ? (
          <Scroller wide>
            <div className={cn("grid gap-6", before && "@min-[720px]/change:grid-cols-2")}>
              {before ? <Side label="Before" blob={before} name={node.name} /> : null}
              <Side label={before ? "After" : null} blob={after} name={node.name} />
            </div>
          </Scroller>
        ) : (
          <Card node={node} version={change.newest} note="This picture can't be shown" />
        )
      }
    </Read>
  );
}

function Side({ label, blob, name }: { label: string | null; blob: Blob; name: string }) {
  const url = useObjectUrl(blob);
  const [failed, setFailed] = useState(false);
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      {label ? <figcaption className="text-sm text-muted-foreground">{label}</figcaption> : null}
      {failed ? (
        <p className="text-sm text-muted-foreground">This picture can't be shown.</p>
      ) : url ? (
        <img src={url} alt={label ? `${label}: ${name}` : name} onError={() => setFailed(true)} className="max-w-full self-start rounded-[10px] border border-line-raised" />
      ) : null}
    </figure>
  );
}

function Pdf({ node, version }: { node: TreeNode; version: Version }) {
  const { workspace } = useActiveWorkspace();
  const storage = useWorkspaceStorage()?.storage ?? null;
  const query = useQuery({ ...fileBlobQuery(storage!, workspace.id, node.id, version.version), enabled: storage !== null, placeholderData: keepPreviousData });
  return (
    <Read query={query}>
      {(content) => {
        const preview = blobPreview(node.name, content);
        return preview.kind === "pdf" ? <PdfPreview blob={preview.blob} name={node.name} /> : <Card node={node} version={version} />;
      }}
    </Read>
  );
}

function Card({ node, version, note }: { node: TreeNode; version: Version; note?: string }) {
  const { download } = useFileActions();
  return <FileCard name={node.name} mediaType={version.mediaType} size={version.size} note={note} onDownload={() => void download(node.id, version.version)} />;
}
