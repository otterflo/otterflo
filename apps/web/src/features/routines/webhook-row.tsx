import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Segmented } from "@otterflo/ui/components/segmented";
import { SoftPanel } from "@otterflo/ui/components/soft-panel";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { ArrowDown01Icon, ArrowRight02Icon, Copy01Icon, HugeiconsIcon, Key01Icon, RefreshIcon, Tick02Icon, WebhookIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { clockTime, dayTitle, momentTitle, rowTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { firstName } from "@/features/chats/format";
import { errorText, routinesApi } from "./api";
import { clockSeconds, deliveryStatus, formatBytes } from "./display";
import { startWords } from "./past";
import type { Firing, Routine, WebhookTrigger } from "./types";
import { SECRET_VARIABLE, SNIPPET_LANGUAGES, signingSnippet, type SnippetLanguage } from "./webhook";

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Copied the ${what}`);
  } catch {
    toast.error(`Couldn't copy the ${what}`, { description: "Select it and copy it by hand." });
  }
}

/**
 * The address a webhook routine is called at, and behind "Set up" what a sender needs: the signing secret,
 * shown once, how to sign a request, and the last ones that came. Refused requests never start
 * anything, so they aren't there (contracts/routines.md, "Webhook").
 */
export function WebhookRow({
  routine,
  trigger,
  secret,
  onSecret,
  firings,
}: {
  routine: Routine;
  trigger: WebhookTrigger;
  /** A new one, while the person stays on the page. */
  secret: string | null;
  onSecret: (secret: string) => void;
  /** Null while they are read. */
  firings: readonly Firing[] | null;
}) {
  const setup = useId();
  const [open, setOpen] = useState(secret !== null);
  useEffect(() => {
    if (secret !== null) setOpen(true);
  }, [secret]);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="flex min-w-0 flex-[1_1_14rem] items-center gap-[7px] text-sm">
          <HugeiconsIcon icon={WebhookIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <code title={trigger.url} className="min-w-0 truncate font-sans text-muted-foreground select-all">
            {trigger.url}
          </code>
        </span>
        <span className="flex items-center gap-2">
          <Button variant="outline" shortcut="mod+shift+u" onClick={() => void copy(trigger.url, "address")}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" />
            Copy
          </Button>
          <Button variant="outline" aria-expanded={open} aria-controls={open ? setup : undefined} onClick={() => setOpen(!open)}>
            Set up
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" className={cn("transition-transform", open && "rotate-180")} />
          </Button>
        </span>
      </div>
      {open ? (
        <ShortcutScope className="flex">
          <SoftPanel id={setup} title="How to send to it" as="h2" className="min-w-0 flex-1 gap-5 px-4 py-4">
            <Pipeline action={routine.action.kind} />
            <Secret routine={routine} secret={secret} onSecret={onSecret} />
            <TryIt url={trigger.url} />
            <Deliveries routine={routine} firings={firings?.filter((firing) => firing.trigger.kind === "webhook") ?? null} />
          </SoftPanel>
        </ShortcutScope>
      ) : null}
    </div>
  );
}

/** Sender → signed → checked → its chat or a task. */
function Pipeline({ action }: { action: Routine["action"]["kind"] }) {
  const steps: ReactNode[] = [
    "Your app sends",
    <>
      <HugeiconsIcon icon={Key01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
      signed
    </>,
    <>
      <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-success" />
      checked
    </>,
    <>
      <ColorIcon name={action === "chat" ? "chats" : "tasks"} size={14} />
      {action === "chat" ? "written in its chat" : "a task"}
    </>,
  ];
  return (
    <ol aria-label="What happens with a request" className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      {steps.map((step, index) => (
        <li key={index} className="flex items-center gap-2">
          {index ? <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.5} aria-hidden className="size-4 text-muted-foreground" /> : null}
          <span className="flex min-h-7 items-center gap-1.5 rounded-[7px] border border-line-raised bg-card px-2.5">{step}</span>
        </li>
      ))}
    </ol>
  );
}

const Part = ({ title, note, end, children }: { title: string; note?: string; end?: ReactNode; children: ReactNode }) => {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <h3 id={id} className="font-semibold">
          {title}
        </h3>
        {note ? <p className="min-w-40 flex-1 text-xs text-muted-foreground">{note}</p> : null}
        {end}
      </div>
      {children}
    </section>
  );
};

const BOX = "min-w-0 rounded-md border border-line-raised bg-card";

function Secret({ routine, secret, onSecret }: { routine: Routine; secret: string | null; onSecret: (secret: string) => void }) {
  const [asking, setAsking] = useState(false);
  const rotate = useMutation({
    mutationFn: () => routinesApi.rotateSecret(routine.id),
    onSuccess: (made) => {
      setAsking(false);
      onSecret(made.secret);
      toast.success("New secret made", { description: "The old one stopped working." });
    },
    onError: (error) => toast.error("Couldn't rotate the secret", { description: errorText(error) }),
  });
  const again = routine.canEdit ? (
    <Button variant="outline" onClick={() => setAsking(true)}>
      <HugeiconsIcon icon={RefreshIcon} strokeWidth={1.75} data-icon="inline-start" />
      Rotate secret
    </Button>
  ) : null;
  return (
    <Part title="Signing secret">
      {secret ? (
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <code className={cn(BOX, "flex-[1_1_14rem] truncate px-2.5 py-1 font-mono text-xs leading-5 select-all")}>{secret}</code>
            <Button variant="outline" onClick={() => void copy(secret, "secret")}>
              <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" />
              Copy secret
            </Button>
            {again}
          </div>
          <p className="text-muted-foreground">Paste it into the sender now. Once you leave this page it's hidden for good, and only a new one can take its place.</p>
        </>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <p className="min-w-40 flex-1 text-muted-foreground">
            Hidden. It was shown once, when it was made.{" "}
            {routine.canEdit ? "Rotate it for a new one: the old one stops working at once." : `Only ${firstName(routine.owner.name)} can rotate it.`}
          </p>
          {again}
        </div>
      )}
      <AlertDialog open={asking} onOpenChange={(open) => !open && setAsking(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <HugeiconsIcon icon={RefreshIcon} strokeWidth={1.5} />
            </AlertDialogMedia>
            <AlertDialogTitle>Rotate the signing secret?</AlertDialogTitle>
            <AlertDialogDescription>The old secret stops working at once. Anything that sends to this address needs the new one.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction shortcut="mod+enter" loading={rotate.isPending} onClick={() => rotate.mutate()}>
              Rotate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Part>
  );
}

function TryIt({ url }: { url: string }) {
  const [language, setLanguage] = useState<SnippetLanguage>("curl");
  const snippet = signingSnippet(language, url);
  return (
    <Part
      title="Try it"
      note="Signs the body with the secret, as your sender should"
      end={<Segmented label="Language" value={language} onChange={setLanguage} items={SNIPPET_LANGUAGES.map(({ id, label }) => ({ value: id, label }))} />}
    >
      <div className={cn(BOX, "relative")}>
        <pre tabIndex={0} aria-label="A signed request" className="overflow-x-auto rounded-md px-3.5 py-3 pr-20 font-mono text-xs leading-5 outline-none focus-visible:bg-accent">
          {snippet}
        </pre>
        <Button variant="outline" size="sm" className="absolute top-2 right-2" onClick={() => void copy(snippet, "snippet")}>
          Copy
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Set <code>{SECRET_VARIABLE}</code> to the secret first. Requests more than five minutes old, over 256 KB or sent twice are refused.
      </p>
    </Part>
  );
}

const DELIVERIES = 20;

function Deliveries({ routine, firings }: { routine: Routine; firings: readonly Firing[] | null }) {
  const { me } = useActiveWorkspace();
  const now = useNow();
  return (
    <Part title="Last requests" note="Only those that were accepted: a refused one starts nothing and isn't kept">
      {!firings ? (
        <p className="text-muted-foreground">Loading them</p>
      ) : firings.length ? (
        <ul>
          {firings.slice(0, DELIVERIES).map((firing) => {
            const status = deliveryStatus(firing);
            const { text, tone } = startWords(firing, routine.owner, me.user.id, now);
            const { taskId } = firing.run ?? {};
            return (
              <li key={firing.id} className="flex min-h-9 min-w-0 items-center gap-3 border-t border-line-subtle">
                <span className="w-32 shrink-0 tabular-nums" title={momentTitle(firing.receivedAt, now)}>
                  {dayTitle(firing.receivedAt, now) === "Today" ? clockSeconds(firing.receivedAt) : `${rowTime(firing.receivedAt, now)}, ${clockTime(firing.receivedAt)}`}
                </span>
                <Tag tone={status === 202 ? "green" : "gray"}>{String(status)}</Tag>
                <span className={cn("min-w-0 flex-1 truncate", tone === "failed" ? "text-destructive" : tone === "waiting" ? "text-tag-amber-foreground" : "text-muted-foreground")} title={text}>
                  {taskId ? (
                    <Link {...at.task({ id: taskId })} className="rounded-sm outline-none hover:underline focus-visible:underline">
                      {text}
                    </Link>
                  ) : (
                    text
                  )}
                </span>
                {firing.payload ? <span className="shrink-0 text-muted-foreground tabular-nums">{formatBytes(firing.payload.bytes)}</span> : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-muted-foreground">Nothing has arrived yet. Send a signed request with the lines above.</p>
      )}
    </Part>
  );
}
