import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { AskLine, EmptyState } from "@otterflo/ui/components/empty-state";
import { Crumbs, PageHeader } from "@otterflo/ui/components/page-header";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { ConnectIcon, Folder01Icon, HistoryIcon, HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { missingName } from "@/features/empty/missing-name";
import { MissingPage } from "@/features/empty/missing-page";
import {
  ChatsPicture,
  CodePicture,
  DesignsPicture,
  HistoryPicture,
  InboxPicture,
  RoutinesPicture,
  TasksPicture,
} from "@/features/empty/pictures";
import { CommandPaletteContext } from "@/shell/command-palette-state";
import { BoardBody, Group } from "./gallery-kit";

/** A page as small as can be: its header, and what stands on it. */
function Page({ icon, name, children }: { icon?: ColorIconName; name: string; children: ReactNode }) {
  return (
    <div className="flex h-[500px] flex-col overflow-hidden rounded-2xl border border-border" data-empty-page={name}>
      <PageHeader>
        <Crumbs items={[{ icon: icon ? <ColorIcon name={icon} /> : undefined, label: name }]} />
      </PageHeader>
      {children}
    </div>
  );
}

/** The line of `AskFirst` (features/empty/ask-first.tsx), which needs a workspace to send anything. */
const ask = (words: string) => <AskLine value={words} onSend={() => Promise.resolve()} />;

function Next({ icon, children }: { icon: IconSvgElement; children: ReactNode }) {
  return (
    <Button size="page">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} data-icon="inline-start" />
      {children}
    </Button>
  );
}

const PALETTE = { open: () => {}, close: () => {} };

/** Every page that can have nothing on it, and the one that isn't there. */
export function EmptyPagesBoard() {
  return (
    <CommandPaletteContext value={PALETTE}>
      <BoardBody>
        <Group title="The pages with nothing on them" note="features/empty: one picture for each, and MissingPage for whatever isn't there.">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,378px),1fr))] gap-5">
            <Page icon="inbox" name="Inbox">
              <EmptyState picture={<InboxPicture />} title="You’re all caught up" action={<Next icon={HistoryIcon}>See what changed today</Next>} />
            </Page>
            <Page icon="chats" name="Chats">
              <EmptyState picture={<ChatsPicture />} title="No chats yet" ask={ask("What can you help with here?")} />
            </Page>
            <Page icon="tasks" name="Tasks">
              <EmptyState picture={<TasksPicture />} title="Nothing to do yet" ask={ask("Make a plan for this week")} />
            </Page>
            <Page icon="designs" name="Designs">
              <EmptyState picture={<DesignsPicture />} title="Nothing drawn yet" ask={ask("Draw a one-page pitch")} />
            </Page>
            <Page icon="code" name="Code">
              <EmptyState picture={<CodePicture />} title="No code here yet" action={<Next icon={ConnectIcon}>Connect GitHub</Next>} />
            </Page>
            <Page icon="routines" name="Routines">
              <EmptyState picture={<RoutinesPicture />} title="Nothing runs on its own yet" ask={ask("Send a summary every Monday")} />
            </Page>
            <Page icon="history" name="History">
              <EmptyState picture={<HistoryPicture />} title="Nothing has changed yet" action={<Next icon={Folder01Icon}>Bring in your files</Next>} />
            </Page>
            <Page name={missingName("/w/acme/f/january-plan")!}>
              <MissingPage name="january-plan" />
            </Page>
          </div>
        </Group>
      </BoardBody>
    </CommandPaletteContext>
  );
}
