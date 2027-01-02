import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { FileName } from "@otterflo/ui/components/file-name";
import { HugeiconsIcon, LaptopIcon } from "@otterflo/ui/lib/icons";
import { failureText } from "@/lib/http/failure-text";
import { plural } from "../format";
import type { RepoMount } from "../types";
import type { PrivateFilesHere } from "./use-private-files";
import { foundWords, leftOutWords, startsPicked, USES, type Use } from "./words";

/** Which of the files git skips agents here may use: the ones in the repo's folder on this computer, and any other in it. */
export function AddPrivateFiles({ mount, here, open, onClose }: { mount: RepoMount; here: PrivateFilesHere; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[540px]">
        <Files mount={mount} here={here} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

function Files({ mount, here, onClose }: { mount: RepoMount; here: PrivateFilesHere; onClose: () => void }) {
  const { found, add } = here;
  // The ones the person chose themselves, whose names say nothing to the app.
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [turned, setTurned] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [use, setUse] = useState<Use>("both");
  const [refused, setRefused] = useState<string | null>(null);
  const rows = [...found.map((file) => ({ path: file.path, words: foundWords(file), starts: startsPicked(file) })), ...chosen.filter((path) => !found.some((file) => file.path === path)).map((path) => ({ path, words: null, starts: true }))];
  const picked = rows.filter(({ path, starts }) => turned.get(path) ?? starts).map(({ path }) => path);
  const turn = (path: string, on: boolean) => setTurned((now) => new Map(now).set(path, on));
  const leftOut = leftOutWords(here.leftOut);

  const chooseOther = async () => {
    setRefused(null);
    try {
      const path = await here.choose();
      if (!path) return;
      if (here.files.some((file) => file.path === path)) {
        setRefused(`Agents here can use ${path} already.`);
        return;
      }
      setChosen((now) => (now.includes(path) ? now : [...now, path]));
      turn(path, true);
    } catch (error) {
      setRefused(failureText(error, "That file can't be used. Try again."));
    }
  };
  const save = () => {
    if (!picked.length || add.isPending) return;
    setRefused(null);
    add.mutate({ files: picked, uses: USES[use].uses }, { onSuccess: onClose, onError: (error) => setRefused(failureText(error, "They weren't added. Try again.")) });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Add private files to {mount.name}</DialogTitle>
        <DialogDescription>{rows.length ? "Found in your copy on this computer. Git skips these." : "Nothing in your copy on this computer looks like keys or settings."}</DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 flex-col gap-3">
        {rows.length ? (
          <ul aria-label="Files git skips" className="max-h-[310px] min-w-0 overflow-y-auto rounded-[10px] border border-line-raised">
            {rows.map(({ path, words, starts }) => (
              <li key={path} className="border-b border-line-subtle last:border-b-0">
                <label className="flex min-h-11 min-w-0 cursor-default items-center gap-3 px-3.5 hover:bg-accent has-focus-visible:bg-accent">
                  <Checkbox checked={turned.get(path) ?? starts} onCheckedChange={(on) => turn(path, on)} />
                  <ColorIcon name="secret" size={16} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                    <FileName name={path} />
                  </span>
                  {words ? <span className="shrink-0 text-xs text-muted-foreground">{words}</span> : null}
                </label>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="min-w-0">{leftOut}</span>
          <button type="button" onClick={() => void chooseOther()} className="rounded-xs text-link outline-none hover:underline focus-visible:underline">
            {rows.length ? "Choose another file" : "Choose a file"}
          </button>
        </div>
        {refused ? (
          <p role="alert" className="text-sm wrap-anywhere text-destructive">
            {refused}
          </p>
        ) : null}
        <p className="flex items-center gap-2 text-sm text-foreground">
          <HugeiconsIcon icon={LaptopIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          They stay on this computer. Otterflo never uploads or commits them.
        </p>
      </div>
      <DialogFooter>
        <span className="mr-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          Used by
          <DropdownMenu>
            <DropdownMenuTrigger render={<ChoiceButton>{USES[use].label}</ChoiceButton>} />
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup value={use} onValueChange={(next) => setUse(next as Use)}>
                {(Object.keys(USES) as Use[]).map((each) => (
                  <DropdownMenuRadioItem key={each} value={each}>
                    {USES[each].label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
        <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        <Button shortcut="mod+enter" loading={add.isPending} disabled={!picked.length} onClick={save}>
          {picked.length ? `Add ${plural(picked.length, "file")}` : "Add files"}
        </Button>
      </DialogFooter>
    </>
  );
}
