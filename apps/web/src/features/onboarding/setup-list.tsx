import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState, type ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Face } from "@otterflo/ui/components/face";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { SetupRow } from "@otterflo/ui/components/setup-row";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { showChat } from "@/features/chats/beside/moves";
import { OutMark } from "@/features/cloud/cloud-bits";
import { useDesktopAppOffer } from "@/features/desktop/get-mac-app";
import type { DesktopAppOffer } from "@/features/desktop/mac-app";
import { useFileActions } from "@/features/files/use-file-actions";
import { catalogQuery } from "@/features/plugins/api";
import { discoverAt } from "@/features/plugins/discover/routes";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { invitationsQuery, settingsTeamsQuery } from "@/features/settings/api";
import { InviteDialog } from "@/features/settings/invite-dialog";
import { membersQuery } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at } from "@/lib/links";
import { isBoolean, useStoredState } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
import type { TreeState } from "@/lib/tree/tree-state";
import { onboardingApi, resumeQuery, storeState } from "./api";
import { broughtFile } from "./first-day-rules";
import { setupItems, type SetupItem } from "./setup-rows";
import type { OnboardingState } from "./types";
import { useAsOpened } from "./use-first-day";

export interface SetupListProps {
  /** Null in a workspace that was made without one. */
  setup: OnboardingState | null;
  files: TreeState;
  teams: readonly Team[];
  /** Under the usual Home it can be put away. On the first day it is what the page is for. */
  canHide: boolean;
}

/**
 * "Finish setting up" at the foot of Home, for the owners and admins of a new workspace: each row leads
 * to where that is done. It goes once everything is, but not while somebody looks at it.
 */
export function SetupList({ setup, files, teams, canHide }: SetupListProps) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const actions = useFileActions();
  const offer = useDesktopAppOffer();
  const items = useSetupItems(setup, files);
  const needed = useAsOpened(
    items?.some(({ done }) => !done),
    workspace.id,
  );
  const [hidden, setHidden] = useStoredState(personKey(`otterflo.onboarding.list.${workspace.id}.hidden`), false, isBoolean);
  const [inviting, setInviting] = useState(false);
  const settingsTeams = useQuery(settingsTeamsQuery(workspace.id)).data ?? [];
  const picker = useRef<HTMLInputElement>(null);
  const general = teams.find((team) => team.isGeneral);
  const write = useMutation({
    mutationFn: () => onboardingApi.startKnowledge(workspace.id),
    onSuccess: (state) => {
      storeState(queryClient, state);
      if (state.knowledge.chatId) showChat(state.knowledge.chatId);
    },
    onError: (error) => toast.error("Couldn't start writing it", { description: failureText(error, "Try again in a moment.") }),
  });

  if (needed === false || (canHide && (hidden || !items))) return null;
  return (
    <>
      <SetupListView
        items={items}
        offer={offer}
        writing={write.isPending}
        onInvite={() => setInviting(true)}
        onFiles={() => picker.current?.click()}
        onWrite={() => {
          if (!write.isPending) write.mutate();
        }}
        onHide={canHide ? () => setHidden(true) : undefined}
      />
      <InviteDialog open={inviting} onOpenChange={setInviting} workspaceId={workspace.id} teams={settingsTeams} />
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (general) void actions.upload(general.rootId, picked);
        }}
      />
    </>
  );
}

/** Undefined while they aren't known. */
function useSetupItems(setup: OnboardingState | null, files: TreeState): SetupItem[] | undefined {
  const { workspace, me } = useActiveWorkspace();
  const open = setup !== null && !setup.finishedAt;
  const resume = useQuery({ ...resumeQuery(), enabled: open });
  const catalog = useQuery(catalogQuery(workspace.id));
  const members = useQuery(membersQuery(workspace.id));
  const invitations = useQuery(invitationsQuery(workspace.id));
  if (catalog.isPending || members.isPending || invitations.isPending || (open && resume.isPending)) return undefined;
  return setupItems({
    role: workspace.role,
    me: me.user.id,
    setup,
    resumes: resume.data?.onboarding?.workspaceId === workspace.id,
    catalog: catalog.data ?? null,
    members: members.data ?? null,
    invitations: invitations.data ?? null,
    brought: setup !== null && broughtFile(setup, files),
  });
}

export interface SetupListViewProps {
  /** Undefined while they aren't known. */
  items: readonly SetupItem[] | undefined;
  /** The desktop app, for somebody in a browser. */
  offer: DesktopAppOffer | null;
  /** The company's page has been asked for just now. */
  writing?: boolean;
  onInvite: () => void;
  onFiles: () => void;
  onWrite: () => void;
  onHide?: () => void;
}

export function SetupListView({ items, offer, writing = false, onInvite, onFiles, onWrite, onHide }: SetupListViewProps) {
  return (
    <section aria-labelledby="home-setup" aria-busy={!items}>
      <SectionTitle
        id="home-setup"
        className="mt-[22px] mb-0.5 px-1"
        action={
          onHide ? (
            <button type="button" onClick={onHide}>
              Hide
            </button>
          ) : null
        }
      >
        Finish setting up
      </SectionTitle>
      {items ? items.map((item) => <Item key={item.key} item={item} writing={writing} onInvite={onInvite} onFiles={onFiles} onWrite={onWrite} />) : <Rows count={3} />}
      {offer ? (
        <a
          href={offer.url ?? offer.allDownloads}
          target="_blank"
          rel="noopener noreferrer"
          title={[offer.needs, offer.note].filter(Boolean).join("\n")}
          className="mt-2.5 ml-1 inline-flex items-center gap-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground pointer-coarse:-mb-3 pointer-coarse:py-3"
        >
          {offer.label}
          <OutMark />
        </a>
      ) : null}
    </section>
  );
}

function Item({ item, writing, onInvite, onFiles, onWrite }: { item: SetupItem } & Pick<SetupListViewProps, "writing" | "onInvite" | "onFiles" | "onWrite">): ReactNode {
  const { title, done } = item;
  switch (item.key) {
    case "folders":
      return <SetupRow done={done} title={title} render={<Link to="/onboarding" />} />;
    case "tools":
      return (
        <SetupRow
          done={done}
          title={title}
          render={<Link {...at.plugins()} search={{}} />}
          end={item.apps.map(({ provider, name, group }) => (
            <Tooltip key={provider}>
              <TooltipTrigger render={<Link {...discoverAt.app(provider)} aria-label={name} />}>
                <ProviderTile provider={provider} group={group} size={20} />
              </TooltipTrigger>
              <TooltipContent>{name}</TooltipContent>
            </Tooltip>
          ))}
        />
      );
    case "people":
      return (
        <SetupRow
          done={done}
          title={title}
          onClick={onInvite}
          end={
            item.people.length > 0 ? (
              <span className="flex items-center gap-1">
                {item.people.map(({ name, image }) => (
                  <Face key={name} name={name} picture={image} size={22} />
                ))}
              </span>
            ) : null
          }
        />
      );
    case "files":
      return <SetupRow done={done} title={title} onClick={onFiles} end={<ColorIcon name="computer" size={20} />} />;
    case "company":
      return <SetupRow done={done} title={title} onClick={onWrite} end={writing ? <Spinner className="size-4" /> : null} />;
  }
}

/** Rows on their way, as high as they will be. */
function Rows({ count }: { count: number }) {
  return Array.from({ length: count }, (_, index) => (
    <div key={index} aria-hidden className="flex h-[46px] items-center gap-3 border-b border-line-subtle px-1 last:border-b-transparent">
      <Skeleton className="size-[18px] shrink-0" />
      <Skeleton className={index === 1 ? "h-2.5 w-28" : "h-2.5 w-44"} />
    </div>
  ));
}
