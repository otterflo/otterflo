import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { HugeiconsIcon, Logout01Icon } from "@otterflo/ui/lib/icons";
import { meQuery } from "@/lib/api/queries";
import { initials } from "@/lib/api/use-workspace";
import { authClient } from "@/lib/auth/auth-client";

/**
 * Pages about workspaces rather than in one (W89, W90): the otter at the top left, who is signed
 * in at the top right, and the page centered on the sidebar gray.
 */
export function OutsideLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-sidebar text-foreground">
      <header className="flex h-14 shrink-0 items-center justify-between px-6">
        <OtterMark size={22} title="Otterflo" />
        <AccountChip />
      </header>
      <main className="flex flex-1 flex-col items-center px-4 pb-24" style={{ paddingTop: "clamp(32px, 20vh, 180px)" }}>
        {children}
      </main>
    </div>
  );
}

/** The signed-in person's address; its menu signs out, to use another account. */
function AccountChip() {
  const me = useQuery({ ...meQuery(), retry: false });
  const switchAccount = useUseAnotherAccount();
  const user = me.data?.user;
  if (!user) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex h-7 items-center gap-2 rounded-full border border-border bg-background pr-2.5 pl-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:border-border-focus aria-expanded:text-foreground">
        <Avatar size="2xs">
          {user.image ? <AvatarImage src={user.image} alt="" /> : null}
          <AvatarFallback>{initials(user.name || user.email)}</AvatarFallback>
        </Avatar>
        {user.email}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={() => switchAccount()}>
          <HugeiconsIcon icon={Logout01Icon} strokeWidth={1.5} />
          Use another account
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Signs out and goes to sign in, coming back to this page after. */
export function useUseAnotherAccount(): () => void {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return () => {
    const here = `${window.location.pathname}${window.location.search}`;
    void authClient.signOut().finally(() => {
      queryClient.clear();
      void navigate({ to: "/sign-in", search: { redirect: here } });
    });
  };
}
