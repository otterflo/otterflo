import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogContent, DialogTitle } from "@otterflo/ui/components/dialog";
import { toast } from "@otterflo/ui/components/sonner";
import { CloudIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { openBlankTab, sendTabTo } from "@/features/plugins/hand-off";
import { cloudApi, cloudKeys, invalidateCloud } from "./api";
import { OutMark } from "./cloud-bits";
import { linkEnding, type LinkEnding } from "./format";
import { onLinkReturn } from "./hand-off";
import type { LinkRequest, StartedLink } from "./types";

/*
 * Linking the server (W127): app.otterflo.com in a tab opened on the click, "Waiting for
 * app.otterflo.com" here while the person signs in and says yes there, then the server linked
 * ("This server is linked") or the ending the request came back with. Nothing is kept on an ending.
 */

type Phase = { step: "idle" } | { step: "starting" } | { step: "waiting"; link: StartedLink } | { step: "ended"; ending: LinkEnding };

/** `start()` belongs in a click handler: the tab it opens at once is what browsers let through. */
export function useLinkFlow(): { start: () => void; dialog: ReactNode } {
  const queryClient = useQueryClient();
  const { me } = useActiveWorkspace();
  const [phase, setPhase] = useState<Phase>({ step: "idle" });
  const tab = useRef<Window | null>(null);

  const start = () => {
    tab.current = openBlankTab();
    setPhase({ step: "starting" });
    cloudApi
      .start()
      .then((link) => {
        sendTabTo(tab.current, link.url);
        setPhase({ step: "waiting", link });
      })
      .catch((error: unknown) => {
        tab.current?.close();
        tab.current = null;
        setPhase({ step: "idle" });
        toast.error("Couldn’t start the link", { description: error instanceof Error ? error.message : undefined });
      });
  };

  const close = () => setPhase({ step: "idle" });

  const finished = (request: LinkRequest) => {
    if (request.status === "linked") {
      invalidateCloud(queryClient);
      toast.success("This server is linked");
      setPhase({ step: "idle" });
    } else if (request.status === "canceled") {
      setPhase({ step: "idle" });
    } else {
      void queryClient.invalidateQueries({ queryKey: cloudKeys.link });
      setPhase({ step: "ended", ending: linkEnding(request, me.user.name) });
    }
  };

  const dialog = (
    <Dialog open={phase.step !== "idle"} onOpenChange={(open) => !open && phase.step !== "waiting" && close()}>
      {phase.step === "starting" ? (
        <DialogContent className="gap-0 p-0 sm:max-w-[300px]" showCloseButton={false}>
          <DialogTitle className="sr-only">Opening app.otterflo.com</DialogTitle>
          <RingCard title="Opening app.otterflo.com" line="One moment" spinning />
        </DialogContent>
      ) : phase.step === "waiting" ? (
        <Waiting
          link={phase.link}
          onOpenAgain={() => sendTabTo(null, phase.link.url)}
          onCancel={() => {
            void cloudApi.cancel(phase.link.id).catch(() => undefined);
            close();
          }}
          onFinished={finished}
          onWrongPerson={() => setPhase({ step: "ended", ending: linkEnding({ status: "pending", reason: "wrong_person" }, me.user.name) })}
        />
      ) : phase.step === "ended" ? (
        <DialogContent className="gap-0 p-0 sm:max-w-[300px]" showCloseButton={false}>
          <DialogTitle className="sr-only">{phase.ending.title}</DialogTitle>
          <RingCard title={phase.ending.title} line={phase.ending.line} spinning={false}>
            {phase.ending.action ? (
              <Button
                variant="outline"
                size="sm"
                className="h-7.5 px-2.5"
                onClick={() => {
                  close();
                  start();
                }}
              >
                {phase.ending.action}
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" className="h-7.5 px-2.5 text-muted-foreground" onClick={close}>
              Close
            </Button>
          </RingCard>
        </DialogContent>
      ) : null}
    </Dialog>
  );

  return { start, dialog };
}

/** The 300 card: the cloud in a ring (turning while it waits), a title and a line, then its buttons. */
function RingCard({ title, line, spinning, children }: { title: string; line: string; spinning: boolean; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3.5 px-5 pt-6 pb-5">
      <span className="relative flex size-14 items-center justify-center">
        <span aria-hidden className="flex size-9 items-center justify-center rounded-[9px] bg-primary text-primary-foreground">
          <HugeiconsIcon icon={CloudIcon} strokeWidth={1.7} className="size-5" />
        </span>
        <svg aria-hidden width="56" height="56" viewBox="0 0 56 56" className="absolute inset-0" fill="none" strokeWidth="2.5">
          <circle cx="28" cy="28" r="26" stroke="var(--color-border)" />
          {spinning ? <path d="M28 2A26 26 0 0 1 54 28" stroke="var(--color-primary)" strokeLinecap="round" className="origin-center animate-spin [animation-duration:1.4s]" /> : null}
        </svg>
      </span>
      <span className="flex flex-col items-center gap-1 text-center">
        <span className="text-[15px] leading-5 font-semibold text-foreground">{title}</span>
        <span className="text-xs text-muted-foreground">{line}</span>
      </span>
      {children ? <span className="flex gap-2">{children}</span> : null}
    </div>
  );
}

function Waiting({
  link,
  onOpenAgain,
  onCancel,
  onFinished,
  onWrongPerson,
}: {
  link: StartedLink;
  onOpenAgain: () => void;
  onCancel: () => void;
  onFinished: (request: LinkRequest) => void;
  onWrongPerson: () => void;
}) {
  // Every 2 seconds while it waits, and at once when the last tab says it is back.
  const polled = useQuery({
    queryKey: cloudKeys.request(link.id),
    queryFn: () => cloudApi.request(link.id),
    refetchInterval: (query) => (!query.state.data || query.state.data.status === "pending" ? 2_000 : false),
    refetchIntervalInBackground: true,
  });
  const { refetch } = polled;
  // The parent's handlers change every render; the channel listens once.
  const handlers = useRef({ onFinished, onWrongPerson });
  handlers.current = { onFinished, onWrongPerson };
  useEffect(
    () =>
      onLinkReturn((message) => {
        // Back as someone else: the request stays open for the admin who started it.
        if (message.status === "error" && message.reason === "wrong_person") handlers.current.onWrongPerson();
        else void refetch();
      }),
    [refetch],
  );
  const finishedOnce = useRef(false);
  useEffect(() => {
    const current = polled.data;
    if (!current || current.status === "pending" || finishedOnce.current) return;
    finishedOnce.current = true;
    handlers.current.onFinished(current);
  }, [polled.data]);
  return (
    <DialogContent className="gap-0 p-0 sm:max-w-[300px]" showCloseButton={false}>
      <DialogTitle className="sr-only">Waiting for app.otterflo.com</DialogTitle>
      <RingCard title="Waiting for app.otterflo.com" line="Finish in the new tab" spinning>
        <Button variant="outline" size="sm" className="h-7.5 px-2.5" onClick={onOpenAgain}>
          Open again
          <OutMark className="text-muted-foreground" />
        </Button>
        <Button variant="ghost" size="sm" className="h-7.5 px-2.5 text-muted-foreground" onClick={onCancel}>
          Cancel
        </Button>
      </RingCard>
    </DialogContent>
  );
}
