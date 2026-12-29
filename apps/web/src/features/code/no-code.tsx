import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { Add01Icon, HugeiconsIcon, PlugSocketIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useEmptyPage } from "@/features/chats/beside/about";
import { CodePicture } from "@/features/empty/pictures";
import { menuIcon } from "@/features/icons/drawings";
import { canManageWorkspace } from "@/features/settings/permissions";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { PageTop } from "@/shell/page-top";
import type { NoCode } from "./repos";

/** Code before there is any: what is missing, and the one thing to do about it for whoever can. */
export function NoCodePage({ why }: { why: NoCode }) {
  const { workspace } = useActiveWorkspace();
  // There is nothing to talk about yet either.
  useEmptyPage();
  return (
    <>
      <PageTop>
        <Crumbs items={[{ icon: <ColorIcon name={menuIcon("code")} size={16} />, label: "Code" }]} />
      </PageTop>
      <NoCodeYet why={why} manages={canManageWorkspace(workspace.role)} />
    </>
  );
}

export function NoCodeYet({ why, manages }: { why: NoCode; /** An owner or an admin: they connect GitHub and choose the repositories. */ manages: boolean }) {
  const { title, note, action } = words(why, manages);
  return <EmptyState picture={<CodePicture />} as="h1" title={title} note={note} action={action} />;
}

function words(why: NoCode, manages: boolean): { title: string; note?: string; action?: ReactNode } {
  if (why === "not_set_up") {
    return {
      title: "GitHub isn't set up on this server",
      action: (
        <Link {...at.plugins()} className={cn(buttonVariants({ variant: "outline", size: "page" }))}>
          Open Plugins
        </Link>
      ),
    };
  }
  const title = "No code here yet";
  if (!manages) return { title, note: why === "not_connected" ? "An owner or an admin can connect GitHub." : "An owner or an admin can add a repository." };
  return {
    title,
    action: (
      <Link {...at.githubPlugin()} className={cn(buttonVariants({ size: "page" }))}>
        <HugeiconsIcon icon={why === "not_connected" ? PlugSocketIcon : Add01Icon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
        {why === "not_connected" ? "Connect GitHub" : "Add a repository"}
      </Link>
    ),
  };
}
