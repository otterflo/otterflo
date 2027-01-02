import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DetailLine, PageTitle, SectionTitle } from "@otterflo/ui/components/page-title";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Tag } from "@otterflo/ui/components/tag";
import { ArrowDown01Icon, HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import { PageColumn } from "@/features/code/list-page";
import type { PrivateFile, PrivateFileUses } from "@/features/desktop/bridge";
import { useDesktopPlatform } from "@/features/desktop/queries";
import { failureText } from "@/lib/http/failure-text";
import { baseName } from "../format";
import type { RepoMount } from "../types";
import type { PrivateFilesHere } from "./use-private-files";
import { whatItHolds } from "./words";

/*
 * One private file: what it holds by name, and which agents on this computer may use it. No value is ever
 * here. The person changes the file where it is, with their own editor.
 */

/** Its mark in a list and on its page. */
export const PrivateTag = ({ missing = false }: { missing?: boolean }) =>
  missing ? (
    <Tag tone="amber">Missing</Tag>
  ) : (
    <Tag tone="gray" icon={LockKeyIcon}>
      Private
    </Tag>
  );

export const PrivateIcon = ({ className }: { className?: string }) => <ColorIcon name="secret" size={16} className={className} />;

/** What private means here, in a quiet line. */
export const PrivateNote = ({ children }: { children: string }) => (
  <p className="flex items-start gap-2 text-xs text-muted-foreground">
    <span className="flex h-[1lh] shrink-0 items-center">
      <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
    </span>
    {children}
  </p>
);

/** Past this many a file's keys fold. */
const MOST_KEYS = 8;

export function PrivateFilePage({ mount, here, file, onTakenOut }: { mount: RepoMount; here: PrivateFilesHere; file: PrivateFile; /** Where to go once agents no longer have it. */ onTakenOut: () => void }) {
  const { fileManager } = useDesktopPlatform();
  const { add, takeOut, setUses } = here;
  const name = baseName(file.path);
  const uses: PrivateFileUses = { tasks: file.tasks, chats: file.chats };
  const show = () => void here.show(file.path).catch((error: unknown) => toast.error(`Can't show ${name}`, { description: failureText(error, "Try again.") }));
  // Promises and not callbacks: this page goes as soon as the file isn't in the list.
  const stopUsing = async () => {
    try {
      await takeOut.mutateAsync(file.path);
    } catch (error) {
      toast.error(`${name} wasn't taken out`, { description: failureText(error, "Try again.") });
      return;
    }
    const putBack = () => add.mutateAsync({ files: [file.path], uses }).catch((error: unknown) => toast.error(`${name} wasn't added again`, { description: failureText(error, "Try again.") }));
    toast(`Agents no longer get ${name}`, { description: "The file itself stays where it is.", action: { label: "Undo", onClick: () => void putBack() } });
    onTakenOut();
  };
  const change = (next: Partial<PrivateFileUses>) => setUses.mutate({ file: file.path, uses: { ...uses, ...next } }, { onError: (error) => toast.error("Couldn't change it", { description: failureText(error, "Try again.") }) });
  return (
    <PageColumn>
      <header className="flex flex-col gap-2">
        <PageTitle
          count={<PrivateTag missing={file.missing} />}
          actions={
            <>
              <Button variant="ghost" size="page" loading={takeOut.isPending} onClick={() => void stopUsing()}>
                Take out
              </Button>
              {file.missing ? null : (
                <Button variant="outline" size="page" onClick={show}>
                  Show in {fileManager}
                </Button>
              )}
            </>
          }
        >
          {name}
        </PageTitle>
        <DetailLine>
          <span>{file.missing ? "Not on this computer anymore" : "Only on this computer"}</span>
          {file.path === name ? null : <span>{file.path}</span>}
          {file.missing ? null : <span>{whatItHolds(file)}</span>}
          {file.live ? <span>Live keys</span> : null}
        </DetailLine>
      </header>
      {file.missing ? (
        <p className="text-sm text-muted-foreground">Agents work without it until a file is there again.</p>
      ) : (
        <>
          {file.keys.length ? <Keys names={file.keys} /> : null}
          <PrivateNote>{file.keys.length ? "Only names show here. Values are hidden in everything agents write." : "What is in it never shows here. Keys in it are hidden in everything agents write."}</PrivateNote>
        </>
      )}
      <section aria-labelledby="private-file-uses" className="mt-2 flex flex-col gap-1">
        <SectionTitle id="private-file-uses">Where agents may use it</SectionTitle>
        <Use label={`Tasks that change ${mount.name}`} on={file.tasks} onChange={(tasks) => change({ tasks })} />
        <Use label={`Chats about ${mount.name}`} on={file.chats} onChange={(chats) => change({ chats })} />
        <p className="mt-1 text-xs text-muted-foreground">On this computer only. They work with a copy, which Otterflo never uploads or commits.</p>
      </section>
    </PageColumn>
  );
}

const Use = ({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) => (
  <label className="flex min-h-10 min-w-0 cursor-default items-center gap-3 text-sm text-foreground">
    <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
    <Switch checked={on} onCheckedChange={onChange} />
  </label>
);

function Keys({ names }: { names: readonly string[] }) {
  const [all, setAll] = useState(false);
  const shown = all || names.length <= MOST_KEYS + 1 ? names : names.slice(0, MOST_KEYS);
  const more = names.length - shown.length;
  return (
    <ul aria-label="Keys" className="min-w-0 overflow-clip rounded-[10px] border border-line-raised bg-card">
      {shown.map((name) => (
        <li key={name} className="flex min-h-9 items-center border-b border-line-subtle px-3.5 py-1.5 font-mono text-code wrap-anywhere text-foreground last:border-b-0">
          {name}
        </li>
      ))}
      {more ? (
        <li>
          <button type="button" onClick={() => setAll(true)} className="flex h-9 w-full items-center gap-1.5 px-3.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground">
            {more} more
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-3" />
          </button>
        </li>
      ) : null}
    </ul>
  );
}
