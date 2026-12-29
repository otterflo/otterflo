import { useContext, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { FieldError } from "@otterflo/ui/components/field";
import { Label } from "@otterflo/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Cancel01Icon, CheckmarkCircle02Icon, HugeiconsIcon, ImageAdd01Icon, TextIcon } from "@otterflo/ui/lib/icons";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { feedbackInput, feedbackVersion, useSendFeedback, withAttachment, type FeedbackAttachment, type FeedbackKind } from "./api";
import { recentErrors } from "./console-note";
import { prepareScreenshot, type Screenshot } from "./screenshot";

const TITLES: Record<FeedbackKind, string> = { feedback: "Send feedback", bug: "Report a bug", support: "Contact support" };
const KINDS: Record<FeedbackKind, string> = { feedback: "Feedback", bug: "Bug report", support: "Support request" };
const PLACEHOLDERS: Record<FeedbackKind, string> = {
  feedback: "What would make Otterflo better for you?",
  bug: "What happened, and what did you expect?",
  support: "What do you need help with?",
};

const kilobytes = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/**
 * The Help menu's form on hosted Otterflo (contracts/product-api.md, "Feedback (hosted)"): a message, and a screenshot
 * and the tab's recent errors only when the person adds them. It goes privately to the Otterflo team. `attachment`:
 * something the person reports from where they are (a chat answer's Report a problem), shown as a chip they can take off.
 */
export function FeedbackDialog({
  open,
  kind,
  onOpenChange,
  attachment = null,
}: {
  open: boolean;
  kind: FeedbackKind;
  onOpenChange: (open: boolean) => void;
  attachment?: FeedbackAttachment | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        {/* It goes with the window, so the next one starts empty and this one keeps its height while it closes. */}
        <FeedbackForm initialKind={kind} initialAttachment={attachment} />
      </DialogContent>
    </Dialog>
  );
}

function FeedbackForm({ initialKind, initialAttachment }: { initialKind: FeedbackKind; initialAttachment: FeedbackAttachment | null }) {
  const active = useContext(ActiveWorkspaceContext);
  const send = useSendFeedback();
  const [kind, setKind] = useState<FeedbackKind>(initialKind);
  const [message, setMessage] = useState("");
  const [screenshot, setScreenshot] = useState<Screenshot | null>(null);
  const [attached, setAttached] = useState(initialAttachment);
  const [attaching, setAttaching] = useState(false);
  const [withErrors, setWithErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // The tab's errors as they were when the form opened: what the person sees is what goes.
  const [note] = useState(() => ({ text: recentErrors.note(), count: recentErrors.count }));
  const file = useRef<HTMLInputElement>(null);

  async function attach(picture: Blob) {
    setAttaching(true);
    setError(null);
    try {
      setScreenshot(await prepareScreenshot(picture));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That picture couldn't be attached.");
    } finally {
      setAttaching(false);
    }
  }

  async function submit() {
    if (!message.trim()) {
      setError("Write a message first.");
      return;
    }
    setError(null);
    try {
      await send.mutateAsync(
        feedbackInput({
          kind,
          message: withAttachment(message, attached),
          workspaceId: active?.workspace.id ?? null,
          pathname: window.location.pathname,
          version: feedbackVersion(typeof __OTTERFLO_VERSION__ === "string" ? __OTTERFLO_VERSION__ : undefined, import.meta.env.DEV),
          screenshot,
          note: withErrors ? note.text : null,
        }),
      );
      setSent(true);
    } catch (failure) {
      setError(failureText(failure, "It didn't go out. Try again."));
    }
  }

  if (sent) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{TITLES[kind]}</DialogTitle>
        </DialogHeader>
        <div className="flex items-center gap-2.5 py-2 text-sm">
          <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.5} aria-hidden className="size-5 shrink-0 text-success" />
          <p>Thanks, we'll get back to you by email.</p>
        </div>
        <DialogFooter>
          <DialogClose render={<Button shortcut="escape" />}>Done</DialogClose>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{TITLES[kind]}</DialogTitle>
        <DialogDescription>It goes privately to the Otterflo team, never to your workspace.</DialogDescription>
      </DialogHeader>
      <form
        id="send-feedback"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="feedback-message">Message</Label>
            <Select value={kind} onValueChange={(value) => setKind(value as FeedbackKind)} items={KINDS}>
              <SelectTrigger size="page" aria-label="What it is" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(KINDS) as FeedbackKind[]).map((value) => (
                  <SelectItem key={value} value={value}>
                    {KINDS[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Textarea
            id="feedback-message"
            autoFocus
            rows={5}
            maxLength={5000}
            placeholder={PLACEHOLDERS[kind]}
            value={message}
            aria-invalid={error && !message.trim() ? true : undefined}
            onChange={(event) => setMessage(event.target.value)}
            onPaste={(event) => {
              const picture = [...event.clipboardData.files].find((item) => item.type.startsWith("image/"));
              if (!picture) return;
              event.preventDefault();
              void attach(picture);
            }}
            className="max-h-64"
          />
        </div>
        <div className="flex flex-col gap-2">
          {attached ? (
            <span className="flex h-7 w-fit max-w-full items-center gap-1.5 rounded-sm bg-chip pr-1 pl-2 text-xs">
              <HugeiconsIcon icon={TextIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">
                {attached.label} · {kilobytes(new Blob([attached.text]).size)}
              </span>
              <button
                type="button"
                aria-label={`Remove ${attached.label.toLowerCase()}`}
                onClick={() => setAttached(null)}
                className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
              >
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
              </button>
            </span>
          ) : null}
          {screenshot ? (
            <span className="flex h-7 w-fit items-center gap-1.5 rounded-sm bg-chip pr-1 pl-2 text-xs">
              <ColorIcon name="image" size={14} />
              <span>Screenshot · {kilobytes(screenshot.bytes)}</span>
              <button
                type="button"
                aria-label="Remove the screenshot"
                onClick={() => setScreenshot(null)}
                className="flex size-5 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
              >
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
              </button>
            </span>
          ) : (
            <Button type="button" variant="outline" size="sm" className="w-fit" loading={attaching} onClick={() => file.current?.click()}>
              <HugeiconsIcon icon={ImageAdd01Icon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
              Attach a screenshot
            </Button>
          )}
          <input
            ref={file}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(event) => {
              const picture = event.target.files?.[0];
              event.target.value = "";
              if (picture) void attach(picture);
            }}
          />
          <label className="flex items-center gap-2 text-sm text-foreground has-disabled:text-muted-foreground">
            <Checkbox checked={withErrors} disabled={note.count === 0} onCheckedChange={(checked) => setWithErrors(checked === true)} />
            {note.count === 0 ? "No recent errors in this tab" : `Include this tab's recent errors (${note.count})`}
          </label>
          {withErrors ? (
            <pre className="max-h-32 overflow-auto rounded-lg border border-line-raised bg-card p-2 font-mono text-[11px] leading-[14px] whitespace-pre-wrap text-muted-foreground">
              {note.text}
            </pre>
          ) : null}
        </div>
        <FieldError>{error}</FieldError>
      </form>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button type="submit" form="send-feedback" shortcut="mod+enter" loading={send.isPending}>
          Send
        </Button>
      </DialogFooter>
    </>
  );
}
