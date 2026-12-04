import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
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
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import {
  ArrowRight02Icon,
  BubbleChatIcon,
  CheckmarkSquare02Icon,
  Copy01Icon,
  HugeiconsIcon,
  Key01Icon,
  LockKeyIcon,
  RefreshIcon,
  Tick02Icon,
  ViewIcon,
  WebhookIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { firstName } from "@/features/chats/format";
import { useNow } from "@/features/tasks/task-bits";
import type { Run } from "@/features/tasks/types";
import { errorText, routinesApi } from "./api";
import { isAgentTone, OutcomeIcon, TONE_TEXT } from "./bits";
import { clockSeconds, deliveryStatus, firingOutcome, formatBytes, isRunActive, runResult, whenLabel, type Tone } from "./display";
import { SNIPPET_LANGUAGES, signingSnippet, type SnippetLanguage } from "./webhook";
import type { Firing, Routine, WebhookTrigger } from "./types";

/*
 * A webhook routine's setup (W52): its URL, the signing secret shown once (when it's made,
 * rotated, or the routine is taken over) and hidden after, how a sender signs a request, and
 * the last requests that were accepted. Refused requests (a bad signature, a body over 256 KB,
 * too many) never become firings, so they aren't listed (contracts/routines.md, "Webhook").
 */

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Copied the ${what}`);
  } catch {
    toast.error(`Couldn't copy the ${what}`, { description: "Select it and copy it by hand." });
  }
}

export function WebhookSection({
  routine,
  trigger,
  secret,
  onSecret,
  firings,
  runs,
}: {
  routine: Routine;
  trigger: WebhookTrigger;
  /** Shown once, while the person stays on the page. */
  secret: string | null;
  onSecret: (secret: string) => void;
  /** The deliveries, when the webhook is the routine's only trigger. */
  firings: readonly Firing[] | null;
  runs: ReadonlyMap<string, Run>;
}) {
  const [rotating, setRotating] = useState(false);
  const rotate = useMutation({
    mutationFn: () => routinesApi.rotateSecret(routine.id),
    onSuccess: (result) => {
      setRotating(false);
      onSecret(result.secret);
      toast.success("New secret made", { description: "The old one stopped working." });
    },
    onError: (error) => toast.error("Couldn't rotate the secret", { description: errorText(error) }),
  });

  return (
    <>
      <ShortcutScope className="flex flex-col overflow-hidden rounded-xl border border-border bg-background" aria-label="Webhook">
        <div className="flex h-11 items-center gap-2.5 border-b border-border px-3.5">
          <span className="flex size-6 items-center justify-center rounded-sm border border-border bg-muted">
            <HugeiconsIcon icon={WebhookIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          </span>
          <span className="text-sm font-semibold text-foreground">Webhook</span>
          <span className="flex-1" />
          <Pipeline action={routine.action.kind} />
        </div>
        <div className="flex items-center gap-3 border-b border-border px-3.5 py-2.5">
          <span className="w-24 shrink-0 text-xs text-muted-foreground">URL</span>
          <code className="flex h-7 min-w-0 flex-1 items-center truncate rounded-md border border-border bg-muted/50 px-2.5 font-mono text-xs text-foreground" title={trigger.url}>
            {trigger.url}
          </code>
          <Button variant="outline" shortcut="mod+shift+u" onClick={() => void copy(trigger.url, "URL")}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
            Copy
          </Button>
        </div>
        {secret ? (
          <div className="flex flex-col gap-2 bg-warning/6 px-3.5 py-2.5">
            <div className="flex items-center gap-3">
              <span className="flex w-24 shrink-0 flex-col gap-0.5">
                <span className="text-xs text-muted-foreground">Signing secret</span>
                <span className="flex items-center gap-1 text-2xs font-medium text-warning">
                  <HugeiconsIcon icon={ViewIcon} strokeWidth={2} aria-hidden className="size-3" />
                  Shown once
                </span>
              </span>
              <code className="flex h-7 min-w-0 flex-1 items-center truncate rounded-md border border-warning/30 bg-background px-2.5 font-mono text-xs text-foreground select-all">
                {secret}
              </code>
              <Button onClick={() => void copy(secret, "secret")}>
                <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
                Copy secret
              </Button>
            </div>
            <div className="flex items-center gap-1.5 pl-27 text-xs text-muted-foreground">
              <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
              <span className="flex-1">Paste it into the sender now. Once you leave, it's hidden for good and can only be rotated.</span>
              {routine.canEdit ? (
                <button type="button" onClick={() => setRotating(true)} className="shrink-0 font-medium text-link outline-none hover:underline focus-visible:underline">
                  Rotate
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3 px-3.5 py-2.5">
            <span className="w-24 shrink-0 text-xs text-muted-foreground">Signing secret</span>
            <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
              <HugeiconsIcon icon={Key01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
              <span>
                Hidden. It was shown once, when it was made.{" "}
                {routine.canEdit ? "Rotate it for a new one; the old one stops working at once." : `Only ${firstName(routine.owner.name)} can rotate it.`}
              </span>
            </span>
            {routine.canEdit ? (
              <Button variant="outline" onClick={() => setRotating(true)}>
                <HugeiconsIcon icon={RefreshIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
                Rotate secret
              </Button>
            ) : null}
          </div>
        )}
      </ShortcutScope>

      <TryIt url={trigger.url} />

      {firings ? <Deliveries routine={routine} firings={firings.filter((firing) => firing.trigger.kind === "webhook" || firing.trigger.kind === "manual")} runs={runs} /> : null}

      <AlertDialog open={rotating} onOpenChange={(open) => !open && setRotating(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <HugeiconsIcon icon={RefreshIcon} strokeWidth={1.5} />
            </AlertDialogMedia>
            <AlertDialogTitle>Rotate the signing secret?</AlertDialogTitle>
            <AlertDialogDescription>The old secret stops working at once. Anything that sends to this URL needs the new one.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction shortcut="mod+enter" loading={rotate.isPending} onClick={() => rotate.mutate()}>
              Rotate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Sender → signed → checked → its chat or a task. */
function Pipeline({ action }: { action: Routine["action"]["kind"] }) {
  const step = (content: ReactNode, className?: string) => (
    <span className={cn("flex h-5.5 items-center gap-1 rounded-sm border border-border bg-background px-1.5 text-2xs font-medium text-foreground", className)}>{content}</span>
  );
  const arrow = <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.5} aria-hidden className="size-4 text-border-focus" />;
  return (
    <span className="hidden items-center gap-1.5 md:flex" aria-label="A sender signs a request; Otterflo checks it, then runs">
      {step("Sender")}
      {arrow}
      {step(
        <>
          <HugeiconsIcon icon={Key01Icon} strokeWidth={2} aria-hidden className="size-3" />
          signed
        </>,
      )}
      {arrow}
      {step(
        <>
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.25} aria-hidden className="size-3" />
          checked
        </>,
        "border-success/25 bg-success/10 text-success",
      )}
      {arrow}
      {step(
        <>
          <HugeiconsIcon icon={action === "chat" ? BubbleChatIcon : CheckmarkSquare02Icon} strokeWidth={2} aria-hidden className="size-3" />
          {action === "chat" ? "chat" : "task"}
        </>,
      )}
    </span>
  );
}

function TryIt({ url }: { url: string }) {
  const [language, setLanguage] = useState<SnippetLanguage>("curl");
  const snippet = signingSnippet(language, url);
  return (
    <section className="flex flex-col gap-2" aria-label="Try it">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-foreground">Try it</h2>
        <span className="truncate text-xs text-muted-foreground">Signs the body with the secret, as your sender should</span>
        <span className="flex-1" />
        <Tabs value={language} onValueChange={(value) => setLanguage(value as SnippetLanguage)}>
          <TabsList aria-label="Language">
            {SNIPPET_LANGUAGES.map((entry) => (
              <TabsTrigger key={entry.id} value={entry.id} className="px-2">
                {entry.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      <div className="relative rounded-lg border border-border bg-muted/50">
        <pre className="overflow-x-auto px-3.5 py-3 font-mono text-xs leading-5 text-foreground">{snippet}</pre>
        <Button variant="outline" size="sm" className="absolute top-2.5 right-2.5 bg-background" onClick={() => void copy(snippet, "snippet")}>
          <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" />
          Copy
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Set <code className="font-mono">OTTERFLO_WEBHOOK_SECRET</code> to the secret first. Requests more than five minutes old, over 256 KB or sent twice are refused.
      </p>
    </section>
  );
}

function Deliveries({ routine, firings, runs }: { routine: Routine; firings: readonly Firing[]; runs: ReadonlyMap<string, Run> }) {
  const now = useNow(30_000);
  return (
    <section className="flex flex-col gap-2" aria-label="Last deliveries">
      <div className="flex items-baseline gap-2">
        <h2 className="text-sm font-semibold text-foreground">Last deliveries</h2>
        <span className="text-xs text-muted-foreground">Accepted requests only; refused ones start nothing and aren't kept</span>
      </div>
      <div className="overflow-hidden rounded-lg border border-border">
        <div className="flex h-7.5 items-center gap-3 border-b border-border bg-sidebar px-3 text-xs font-medium text-muted-foreground">
          <span className="w-20 shrink-0">Received</span>
          <span className="w-14 shrink-0">Status</span>
          <span className="min-w-0 flex-1">What happened</span>
          <span className="w-16 shrink-0 text-right">Size</span>
        </div>
        {firings.length === 0 ? (
          <div className="flex h-9 items-center px-3 text-xs text-muted-foreground">Nothing has arrived yet. Send a signed request with the snippet above.</div>
        ) : (
          firings.slice(0, 20).map((firing) => <DeliveryRow key={firing.id} routine={routine} firing={firing} run={firing.run ? (runs.get(firing.run.id) ?? null) : null} now={now} />)
        )}
      </div>
    </section>
  );
}

function DeliveryRow({ routine, firing, run, now }: { routine: Routine; firing: Firing; run: Run | null; now: Date }) {
  const manual = firing.trigger.kind === "manual";
  const status = deliveryStatus(firing);
  const active = isRunActive(run?.status ?? firing.run?.status);
  let tone: Tone;
  let text: string;
  if (firing.status === "started" && run) {
    const result = runResult(run);
    tone = result.tone;
    text = `Started${run.taskId ? ` · ${run.taskId}` : ""} · ${active ? `${run.agent.name} working` : result.label}`;
  } else {
    const outcome = firingOutcome(firing);
    tone = outcome.tone;
    text = outcome.label;
  }
  if (manual) text = `${firing.by ? `Run now by ${firstName(firing.by.name)}` : "Run now"} · ${text}`;
  return (
    <div className={cn("flex h-8.5 items-center gap-3 border-b border-border px-3 last:border-b-0", active && "bg-tint")}>
      <span className="w-20 shrink-0 text-xs text-foreground tabular-nums" title={whenLabel(firing.receivedAt, now)}>
        {clockSeconds(firing.receivedAt)}
      </span>
      <span className="w-14 shrink-0">
        {manual ? (
          <span className="text-xs text-muted-foreground">–</span>
        ) : (
          <span className={cn("rounded-sm px-1.5 py-0.5 text-xs font-medium tabular-nums", status === 202 ? "bg-success/10 text-success" : "bg-warning/10 text-warning")}>{status}</span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs">
        <OutcomeIcon tone={tone} />
        {run?.taskId ? (
          <Link {...at.task({ id: run.taskId })} className={cn("truncate outline-none hover:underline focus-visible:underline", tone === "muted" ? "text-muted-foreground" : TONE_TEXT[tone] === TONE_TEXT.success ? "text-foreground" : TONE_TEXT[tone])}>
            {text}
          </Link>
        ) : (
          <span className={cn("truncate", tone === "success" ? "text-foreground" : isAgentTone(tone) ? cn("font-medium", TONE_TEXT[tone]) : TONE_TEXT[tone])} title={firing.error ?? undefined}>
            {text}
          </span>
        )}
      </span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{firing.payload ? formatBytes(firing.payload.bytes) : routine.canEdit ? "–" : ""}</span>
    </div>
  );
}
