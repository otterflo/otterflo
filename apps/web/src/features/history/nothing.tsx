import { Link } from "@tanstack/react-router";
import { useRef } from "react";
import { Button } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Folder01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { HistoryPicture } from "@/features/empty/pictures";
import { useFileActions } from "@/features/files/use-file-actions";
import { useCanWrite, useTeamsByRoot } from "@/features/files/use-teams";
import { allLink, type HistoryFilter } from "./address";
import type { Older } from "./use-history";
import { isFiltered, nothingWords } from "./words";

/** History with nothing in it: in a new workspace, or with a filter that finds nothing. */
export function NothingChanged({ filter, folder, older }: { filter: HistoryFilter; folder: string | null; older: Older }) {
  const looked = older.state === "quiet";
  const title = nothingWords(filter, folder, looked);
  if (!isFiltered(filter)) return <EmptyState picture={<HistoryPicture />} title={title} action={looked ? <LookFurther onClick={older.read} /> : <BringInFiles />} />;
  return (
    <EmptyState
      picture={<HistoryPicture />}
      title={title}
      action={
        <>
          {looked ? <LookFurther onClick={older.read} /> : null}
          <Button size="page" variant="outline" render={<Link {...allLink} />} nativeButton={false}>
            Show everything
          </Button>
        </>
      }
    />
  );
}

const LookFurther = ({ onClick }: { onClick: () => void }) => (
  <Button size="page" variant="outline" onClick={onClick}>
    Look further back
  </Button>
);

/** Files from this computer, for everyone here. Not for a person who can't add any. */
function BringInFiles() {
  const picker = useRef<HTMLInputElement>(null);
  const actions = useFileActions();
  const canWrite = useCanWrite();
  const { byRoot } = useTeamsByRoot();
  const teams = [...byRoot.values()].filter(({ rootId }) => canWrite(rootId));
  const team = teams.find(({ isGeneral }) => isGeneral) ?? teams[0];
  if (!team) return null;
  return (
    <>
      <Button size="page" onClick={() => picker.current?.click()}>
        <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} data-icon="inline-start" />
        Bring in your files
      </Button>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={({ target }) => {
          const picked = Array.from(target.files ?? []);
          target.value = "";
          void actions.upload(team.rootId, picked);
        }}
      />
    </>
  );
}
