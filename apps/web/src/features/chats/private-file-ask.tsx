import { useQueries, useQuery } from "@tanstack/react-query";
import { useContext, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { isConnected } from "@/features/code/repos";
import { desktopPrivateFiles, type DesktopPrivateFiles, type PrivateFile } from "@/features/desktop/bridge";
import { useMacRuns } from "@/features/desktop/queries";
import { mountsQuery } from "@/features/github/api";
import { PrivateIcon } from "@/features/github/private-files/private-file";
import { privateFilesQuery, usePrivateFiles } from "@/features/github/private-files/use-private-files";
import { askedFor, USES } from "@/features/github/private-files/words";
import type { RepoMount } from "@/features/github/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { columnBox } from "./beside/box";
import { ChatItemsChatContext } from "./item-cards/item-context";

/*
 * An agent on this computer said it needs a file that git skips, such as `.env.local`, and the file is in
 * the repo's folder here: the chat offers to add it, under the answer that says so. Only the desktop app
 * can, and only on the computer the agent ran on.
 */

export interface PrivateFileAskProps {
  /** What the agent answered. */
  text: string;
  agentName: string;
  /** The computer it ran on. */
  runnerId: string | null;
}

export function PrivateFileAsk(props: PrivateFileAskProps) {
  const bridge = desktopPrivateFiles();
  // A name with an ending, or that starts with a dot: without one there is nothing to look for.
  return bridge && /\.[a-z]/i.test(props.text) ? <Asked bridge={bridge} {...props} /> : null;
}

function Asked({ bridge, text, agentName, runnerId }: PrivateFileAskProps & { bridge: DesktopPrivateFiles }) {
  const { me, workspace } = useActiveWorkspace();
  const mounts = useQuery(mountsQuery(workspace.id)).data?.filter(isConnected) ?? [];
  const thisComputer = useMacRuns(workspace.id, me.user.id).data?.runnerId ?? null;
  const elsewhere = Boolean(runnerId && thisComputer && runnerId !== thisComputer);
  const repos = useQueries({
    queries: mounts.map((mount) => ({ ...privateFilesQuery(bridge, workspace.id, me.user.id, mount.path), enabled: !elsewhere })),
    combine: (results) => results.flatMap(({ data }, index) => (data?.cloned ? [{ mount: mounts[index]!, found: data.found, notNow: data.notNow }] : [])),
  });
  const asked = elsewhere ? null : askedFor(text, repos);
  return asked ? <Card key={`${asked.mount.id}:${asked.file.path}`} mount={asked.mount} file={asked.file} agentName={agentName} /> : null;
}

function Card({ mount, file, agentName }: { mount: RepoMount; file: PrivateFile; agentName: string }) {
  const chatId = useContext(ChatItemsChatContext);
  const here = usePrivateFiles(mount);
  const [adding, setAdding] = useState(false);
  if (!here) return null;
  const add = async () => {
    setAdding(true);
    try {
      await here.add.mutateAsync({ files: [file.path], uses: USES.both.uses });
    } catch (error) {
      setAdding(false);
      toast.error(`${file.path} wasn't added`, { description: failureText(error, "Try again.") });
      return;
    }
    // The next turn starts with the file there. It goes out as the person's own message, so the chat says what happened.
    const box = columnBox.get();
    if (!box || box.chat !== chatId || box.readOnly) return;
    await box
      .send({ content: `I added ${file.path} to ${mount.name}. Carry on.`, attachments: [] })
      .catch((error: unknown) => toast.error(`${agentName} didn't carry on`, { description: failureText(error, `${file.path} is there. Send a message to go on.`) }));
  };
  const notNow = () => here.sayNotNow.mutate([file.path], { onError: (error) => toast.error("Couldn't put it away", { description: failureText(error, "Try again.") }) });
  return (
    <section aria-label={`Add ${file.path} to ${mount.name}?`} className="flex min-w-0 flex-col gap-3 rounded-lg border border-line-raised bg-card p-3">
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="flex h-5 shrink-0 items-center">
          <PrivateIcon />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-sm font-medium wrap-anywhere text-foreground">
            Add {file.path} to {mount.name}?
          </p>
          <p className="text-xs text-muted-foreground">
            {file.live ? "Its keys look like the live ones. " : ""}It stays on this computer, and {agentName} carries on with it.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button loading={adding} onClick={() => void add()}>
          Add it
        </Button>
        <Button variant="ghost" disabled={adding} onClick={notNow}>
          Not now
        </Button>
      </div>
    </section>
  );
}
