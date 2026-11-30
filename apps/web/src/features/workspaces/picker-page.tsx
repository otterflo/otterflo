import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Add01Icon, ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { timeAgo } from "@/features/chats/format";
import { meQuery } from "@/lib/api/queries";
import { roleLabel } from "@/lib/api/use-workspace";
import { at, pathIn, safePath } from "@/lib/links";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { OutsideLayout } from "./outside-layout";
import { usePageTitle } from "./tab-identity";

/**
 * W90, "Choose a workspace": at `/` for someone in several workspaces whose browser remembers
 * none, and at `/workspaces` always ("Go to your workspaces"). `?next=` opens that page in the
 * workspace picked, for an old link.
 */
export function WorkspacePicker() {
  const { data: me } = useSuspenseQuery(meQuery());
  const search = useSearch({ strict: false }) as { next?: string };
  // `?next=/tasks/MKT-12?view=list`: a path in the workspace, and its query.
  const [nextPath = "", nextQuery = ""] = (safePath(search.next) ?? "").split("?");
  const nextSearch = Object.fromEntries(new URLSearchParams(nextQuery));
  usePageTitle("Choose a workspace · Otterflo");
  return (
    <OutsideLayout>
      <ShortcutScope page className="flex w-full max-w-[516px] flex-col gap-4">
        <div className="flex flex-col gap-0.5 px-0.5">
          <h1 className="text-xl font-semibold tracking-[-0.01em]">Choose a workspace</h1>
          <p className="text-sm text-muted-foreground">Signed in as {me.user.email}</p>
        </div>
        <nav aria-label="Your workspaces" className="flex flex-col rounded-xl border border-border bg-background p-1 shadow-xs">
          {me.workspaces.map((workspace) => (
            <Link
              key={workspace.id}
              to={`${pathIn(workspace.slug, at.home())}${nextPath}`}
              search={nextSearch}
              className="group flex h-[52px] items-center gap-3 rounded-lg px-3 outline-none hover:bg-accent focus-visible:bg-accent"
            >
              <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={28} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{workspace.name}</span>
                <span className="truncate text-xs text-muted-foreground">/w/{workspace.slug}</span>
              </span>
              <span className="w-20 shrink-0 text-xs text-muted-foreground">{roleLabel(workspace.role)}</span>
              <span className="w-20 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{timeAgo(workspace.lastActiveAt)}</span>
              <HugeiconsIcon
                icon={ArrowRight01Icon}
                strokeWidth={1.5}
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
              />
            </Link>
          ))}
          <div className="mx-2 my-1 h-px bg-border" />
          <Link
            to="/workspaces/new"
            search={{}}
            className="flex h-12 items-center gap-3 rounded-lg px-3 text-sm font-medium outline-none hover:bg-accent focus-visible:bg-accent"
          >
            <span className="flex size-7 items-center justify-center rounded-[7px] border border-dashed border-foreground/25 text-muted-foreground">
              <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} aria-hidden className="size-4" />
            </span>
            New workspace
          </Link>
        </nav>
      </ShortcutScope>
    </OutsideLayout>
  );
}
