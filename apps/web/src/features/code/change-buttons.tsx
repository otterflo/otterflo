import { useState, type ReactNode, type RefObject } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { cn } from "@otterflo/ui/lib/utils";
import { useConnectGithub } from "@/features/github/accounts";
import { usePullScope } from "@/features/github/pull/context";
import type { ChangeActs } from "./change-acts";
import type { ChangeButton, ChangeView } from "./change-view";
import { AskReviewPanel, ReviewPanel } from "./change-people";

/** A panel over the page: this person's review, or whom to ask for one. Its button opens it, and so does the menu. */
export type ChangePanel = "review" | "ask_review";

interface ButtonsProps {
  view: ChangeView;
  acts: ChangeActs;
  panel: ChangePanel | null;
  onPanel: (panel: ChangePanel | null) => void;
  /** Where GitHub sends somebody back to after they connect: this page. */
  returnTo: string;
}

/** The change's one button, which ⌘↵ presses, and seldom a second one beside it. */
export function ChangeButtons({ view, ...props }: ButtonsProps) {
  if (!view.main && !view.second) return null;
  return (
    <>
      {view.second ? <ActButton button={view.second} {...props} /> : null}
      {view.main ? <ActButton button={view.main} main {...props} /> : null}
    </>
  );
}

function ActButton({ button, main = false, acts, panel, onPanel, returnTo }: Omit<ButtonsProps, "view"> & { button: ChangeButton; main?: boolean }) {
  const { page } = usePullScope();
  const connect = useConnectGithub();
  const [asking, setAsking] = useState(false);
  const { act, label, quiet = false, waits, asks } = button;
  const look = { size: "page" as const, variant: quiet ? ("outline" as const) : ("default" as const), ...(main && !quiet ? { shortcut: "mod+enter" as const } : {}) };

  if (act === "open_github") {
    return (
      <a href={page.url} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: "outline", size: "page" }))}>
        {label}
      </a>
    );
  }
  if (act === "connect") {
    return (
      <Button {...look} loading={connect.pending} onClick={() => connect.start(returnTo)}>
        {label}
      </Button>
    );
  }
  if (act === "review" || act === "ask_review") {
    return (
      <Panel kind={act} open={panel === act} onOpen={(open) => onPanel(open ? act : null)}>
        <PopoverTrigger render={<Button {...look} />}>{label}</PopoverTrigger>
      </Panel>
    );
  }
  const run = () => {
    if (act === "fix_check") acts.run(act, { check: button.check });
    else acts.run(act);
  };
  const going = acts.going?.act === act;
  const press = (
    <Button {...look} disabled={Boolean(waits) || (acts.going !== null && !going)} loading={going} onClick={asks ? () => setAsking(true) : run}>
      {label}
    </Button>
  );
  return (
    <>
      {waits ? (
        <Tooltip>
          {/* A button that can't be pressed can't say why: what is around it does. */}
          <TooltipTrigger render={<span tabIndex={0} role="note" aria-label={`${label}: ${waits}`} className="rounded-[9px] outline-none focus-visible:bg-accent" />}>{press}</TooltipTrigger>
          <TooltipContent>{waits}</TooltipContent>
        </Tooltip>
      ) : (
        press
      )}
      {asks ? (
        <AlertDialog open={asking} onOpenChange={setAsking}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{asks.title}</AlertDialogTitle>
              {asks.text ? <AlertDialogDescription>{asks.text}</AlertDialogDescription> : null}
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                shortcut="mod+enter"
                onClick={() => {
                  setAsking(false);
                  run();
                }}
              >
                Merge anyway
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </>
  );
}

/** The review or the people to ask, at its button, or at the menu it was picked from (`anchor`). */
export function Panel({ kind, open, onOpen, anchor, children }: { kind: ChangePanel; open: boolean; onOpen: (open: boolean) => void; anchor?: RefObject<HTMLElement | null>; children?: ReactNode }) {
  return (
    <Popover open={open} onOpenChange={onOpen}>
      {children}
      <PopoverContent anchor={anchor} align="end" className={kind === "review" ? "w-[340px] max-w-[calc(100vw-2rem)]" : "w-72"}>
        {kind === "review" ? <ReviewPanel onDone={() => onOpen(false)} /> : <AskReviewPanel onDone={() => onOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}
