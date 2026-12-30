import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { createContext, useContext, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Face } from "@otterflo/ui/components/face";
import { OtterLockup } from "@otterflo/ui/components/otter-lockup";
import { ArrowLeft01Icon, HugeiconsIcon, Logout01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { meQuery } from "@/lib/api/queries";
import { signOutHere } from "@/lib/auth/sign-out";
import { DevTrafficLights, hasTrafficLights, topRowStyle, TRAFFIC_LIGHTS, windowDragRegion } from "@/shell/window-chrome";

/*
 * The page of everyone who isn't in a workspace yet, or not in this one: signing in, an invitation, a
 * new company, choosing a workspace, another app that asks for permission. The logo stands over one
 * sheet, and the sheet has all there is to read and to do. Nothing else is drawn.
 */

/** The sheet: a class for the one form or section that is it. What is in it says how close it comes to the edge. */
export const SHEET = "flex w-full flex-col rounded-[16px] border border-guest-line bg-card";
/** How far a sheet's content stays from its edge, unless it is a list. */
export const SHEET_PADDING = "p-5 sm:p-8";
/** A field in a sheet: 40px, with the main color's edge while somebody types in it. On a phone 44 and 16px words, or the browser zooms in on it. */
export const SHEET_FIELD =
  "h-10 rounded-[9px] px-3 transition-[border-color,box-shadow] focus-visible:border-primary focus-visible:shadow-[inset_0_0_0_0.5px_var(--primary)] aria-invalid:focus-visible:shadow-[inset_0_0_0_0.5px_var(--destructive)] max-sm:h-11 max-sm:text-md";
/** A button across a sheet, with `size="page"`: 40px, and 44 on a phone. */
export const SHEET_BUTTON = "h-10 w-full max-sm:h-11";

interface Head {
  /** The page's question. */
  title?: ReactNode;
  /** Over the title: whose page it is, such as the square of a workspace. */
  mark?: ReactNode;
  /** Under the title: one line. */
  line?: ReactNode;
}

const PageHead = createContext<Head>({});

export interface GuestFrameProps extends Head {
  /** The sheet's, in pixels. */
  width?: 416 | 440 | 480 | 520 | 720 | 900;
  /** Shows who is signed in, at the top right, with a menu to use another account. */
  account?: boolean;
  /** The way back, at the top left: "Back to Acme". */
  back?: { label: string; onClick: () => void };
  /** Under the sheet. */
  footer?: ReactNode;
  /** The page is loading: a screen reader hears it, and there is no sheet yet. */
  busy?: boolean;
  /** The sheet: an element with `SHEET`. It begins with `<SheetHead />` when the page has a title, and with a heading of its own when it has none. */
  children?: ReactNode;
}

export function GuestFrame({ title, mark, line, width = 416, account = false, back, footer, busy = false, children }: GuestFrameProps) {
  // A wide sheet grows while somebody fills it in. It keeps its place at the top then, and never moves away under a hand.
  const grows = width >= 720;
  return (
    <div className="relative isolate flex min-h-svh flex-col">
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 bg-(image:--guest)" />
      <DevTrafficLights />
      <GuestHeader account={account} back={back} />
      <main
        aria-busy={busy || undefined}
        className={cn("flex flex-1 flex-col items-center px-4 pt-16 pb-12", grows ? "sm:pt-[clamp(56px,14svh,168px)]" : "sm:justify-center sm:pt-20 sm:pb-20")}
      >
        {/* Alone on a page that loads it would jump as soon as the sheet is there, so it waits a moment. */}
        <OtterLockup className={cn("shrink-0", busy && !children && "animate-in duration-200 fade-in-0 [animation-delay:400ms] [animation-fill-mode:both]")} />
        <div className="flex w-full flex-col items-center pt-7" style={{ maxWidth: width }}>
          <PageHead value={{ title, mark, line }}>{children}</PageHead>
          {footer ? <div className="pt-7 text-center text-sm text-muted-foreground [overflow-wrap:anywhere]">{footer}</div> : null}
        </div>
      </main>
    </div>
  );
}

/** The first thing in a sheet: the page's title and the line under it, as `GuestFrame` got them. Nothing on a page without a title. */
export function SheetHead({ className }: { className?: string }) {
  const { title, mark, line } = useContext(PageHead);
  if (!title) return null;
  return (
    <div className={cn("flex flex-col items-center gap-1.5 text-center", className)}>
      {mark ? <div className="pb-2.5">{mark}</div> : null}
      <h1 className="line-clamp-3 text-[24px] leading-[30px] font-semibold tracking-[-0.02em] text-balance [overflow-wrap:anywhere]">{title}</h1>
      {line ? <p className="max-w-full text-sm text-balance text-muted-foreground [overflow-wrap:anywhere]">{line}</p> : null}
    </div>
  );
}

/** The way back and who is signed in, along the top. In the Mac app this strip moves the window, is as high as a page's top row, and the way back stands beside the window's three buttons, clear of them. */
function GuestHeader({ account, back }: Pick<GuestFrameProps, "account" | "back">) {
  const lights = hasTrafficLights();
  return (
    <header
      {...windowDragRegion()}
      style={lights ? topRowStyle() : undefined}
      className={cn("absolute inset-x-0 top-0 z-10 flex items-center justify-between px-4 sm:px-6", lights ? "h-(--top-row)" : "h-14 sm:h-16")}
    >
      {back ? (
        <button
          type="button"
          onClick={back.onClick}
          style={lights ? { marginLeft: TRAFFIC_LIGHTS.clear - 24 } : undefined}
          className="flex h-7 max-w-56 items-center gap-1 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline max-sm:h-11"
        >
          <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
          <span className="truncate">{back.label}</span>
        </button>
      ) : (
        <span />
      )}
      {account ? <AccountFace /> : null}
    </header>
  );
}

/** The signed-in person; the menu says which address they are signed in with, and signs out to use another. */
function AccountFace() {
  const me = useQuery({ ...meQuery(), retry: false });
  const switchAccount = useUseAnotherAccount();
  const user = me.data?.user;
  if (!user) return null;
  const name = user.name || user.email;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`Your account, ${name}`} className="-m-1 flex rounded-full p-1 outline-none hover:bg-current/8 focus-visible:bg-current/12 aria-expanded:bg-current/12 max-sm:-m-2 max-sm:p-2">
        <Face name={name} picture={user.image} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex flex-col font-normal">
            {user.name ? <span className="truncate text-sm font-medium text-foreground">{user.name}</span> : null}
            <span className="truncate text-xs text-muted-foreground">{user.email}</span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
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
    void signOutHere()
      .catch(() => undefined)
      .then(() => {
        queryClient.clear();
        void navigate({ to: "/sign-in", search: { redirect: here } });
      });
  };
}
