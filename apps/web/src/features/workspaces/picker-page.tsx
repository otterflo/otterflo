import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { Add01Icon, ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { GuestFrame, SHEET, SHEET_FIELD, SheetHead } from "@/features/auth/guest-frame";
import { timeAgo } from "@/features/chats/format";
import { meQuery } from "@/lib/api/queries";
import { roleLabel } from "@/lib/api/use-workspace";
import { at, pathIn, safePath } from "@/lib/links";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { MANY_WORKSPACES, matchingWorkspaces } from "./find-workspace";
import { usePageTitle } from "./tab-identity";

/**
 * "Choose a workspace": at `/` for someone in several workspaces whose browser remembers none, and at
 * `/workspaces` always ("Go to your workspaces"). `?next=` opens that page in the workspace picked, for
 * an old link.
 */
export function WorkspacePicker() {
  const { data: me } = useSuspenseQuery(meQuery());
  const search = useSearch({ strict: false }) as { next?: string };
  const navigate = useNavigate();
  const [words, setWords] = useState("");
  // `?next=/tasks/MKT-12?view=list`: a path in the workspace, and its query.
  const [nextPath = "", nextQuery = ""] = (safePath(search.next) ?? "").split("?");
  const nextSearch = Object.fromEntries(new URLSearchParams(nextQuery));
  const placeIn = (slug: string) => ({ to: `${pathIn(slug, at.home())}${nextPath}`, search: nextSearch });
  usePageTitle("Choose a workspace · Otterflo");
  const many = me.workspaces.length >= MANY_WORKSPACES;
  const shown = many ? matchingWorkspaces(me.workspaces, words) : me.workspaces;
  return (
    <GuestFrame title="Choose a workspace" line={`Signed in as ${me.user.email}`} width={520} account>
      <ShortcutScope page className={cn(SHEET, "p-2")}>
        <SheetHead className="px-3 pt-6 pb-[18px]" />
        {many ? (
          <form
            className="p-1.5 pb-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (words.trim() && shown[0]) void navigate(placeIn(shown[0].slug));
            }}
          >
            <Input
              type="search"
              aria-label="Find a workspace"
              placeholder="Find a workspace"
              autoComplete="off"
              autoFocus
              value={words}
              onChange={(event) => setWords(event.target.value)}
              className={SHEET_FIELD}
            />
          </form>
        ) : null}
        <nav aria-label="Your workspaces" className="flex flex-col">
          <div className={cn("flex flex-col", many && "max-h-[max(208px,calc(100svh-400px))] overflow-y-auto")}>
            {shown.map((workspace) => (
              <Link
                key={workspace.id}
                {...placeIn(workspace.slug)}
                onPointerEnter={showCutText}
                className="group flex h-14 shrink-0 items-center gap-3 rounded-[14px] px-3 outline-none hover:bg-accent focus-visible:bg-accent"
              >
                <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={28} />
                <span className="flex min-w-0 flex-1 flex-col text-left">
                  <span {...CUT} className="truncate text-sm font-medium">
                    {workspace.name}
                  </span>
                  <span {...CUT} className="truncate text-xs text-muted-foreground">
                    /w/{workspace.slug}
                  </span>
                </span>
                <span className="w-20 shrink-0 text-xs text-muted-foreground max-sm:hidden">{roleLabel(workspace.role)}</span>
                <span className="w-20 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{timeAgo(workspace.lastActiveAt)}</span>
                <HugeiconsIcon
                  icon={ArrowRight01Icon}
                  strokeWidth={1.5}
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 max-sm:hidden"
                />
              </Link>
            ))}
            {shown.length === 0 ? <p className="px-3 py-4 text-sm text-muted-foreground">No workspaces match “{words.trim()}”</p> : null}
          </div>
          <div className="mx-3 my-1 h-px bg-border" />
          <Link
            to="/workspaces/new"
            search={{}}
            className="flex h-12 shrink-0 items-center gap-3 rounded-[14px] px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:bg-accent"
          >
            <span className="flex size-7 items-center justify-center rounded-[7px] border border-dashed border-foreground/25 text-muted-foreground">
              <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} aria-hidden className="size-4" />
            </span>
            New workspace
          </Link>
        </nav>
      </ShortcutScope>
    </GuestFrame>
  );
}
