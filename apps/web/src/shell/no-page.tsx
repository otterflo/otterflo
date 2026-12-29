import { useEffect, useState, type ReactNode } from "react";
import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { missingName } from "@/features/empty/missing-name";
import { MissingPage } from "@/features/empty/missing-page";
import { followConnection, tryAgain } from "./page-code";
import { WindowDragRow } from "./window-chrome";

/*
 * What stands where a page would: nothing is at its address, or it failed. In a workspace only the
 * page's own place changes (./routes.ts): the left menu, the side panel and the chat stay, so there
 * is always a way on. Anywhere else it has the whole window (router.tsx), and the first row moves
 * that window in the Otterflo app.
 */

/** What anything that failed offers: a page here, a side panel or a chat in its own place. */
export { tryAgain };

/** Nothing is at this address in the workspace. */
export function NoPageHere() {
  const path = useRouterState({ select: (router) => router.location.pathname });
  return (
    <>
      <WindowDragRow />
      <MissingPage name={missingName(path)} />
    </>
  );
}

/** Nothing is at this address, and it names no workspace. */
export function NoAddressHere() {
  return (
    <WholeWindow>
      <MissingPage
        note="Check the address for a typo."
        action={
          <Link to="/" search={{}} className={buttonVariants({ size: "page" })}>
            Go to Otterflo
          </Link>
        }
      />
    </WholeWindow>
  );
}

/** A section's page failed. Going to another section and back draws it anew, too. */
export function PageFailed() {
  return (
    <>
      <WindowDragRow />
      <Failed />
    </>
  );
}

/** The frame failed, or a page outside it. */
export function AppFailed() {
  return (
    <WholeWindow>
      <Failed />
    </WholeWindow>
  );
}

function Failed() {
  const router = useRouter();
  const [waits, setWaits] = useState(() => navigator.onLine === false);
  useEffect(() => followConnection(() => router.invalidate(), setWaits), [router]);
  if (waits) return <EmptyState as="h1" title="You’re offline" note="This page opens once you’re connected again." />;
  return (
    <EmptyState
      as="h1"
      title="Something went wrong"
      action={
        <Button size="page" onClick={tryAgain}>
          Try again
        </Button>
      }
    />
  );
}

function WholeWindow({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      <WindowDragRow />
      {children}
    </div>
  );
}
