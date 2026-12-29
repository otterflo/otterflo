import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Spinner } from "@otterflo/ui/components/spinner";
import { composing } from "@otterflo/ui/lib/composing";
import { growWithWords } from "@otterflo/ui/lib/grow-field";
import { errorText } from "@/features/github/pull/api";
import { WriteError } from "@/features/github/pull/bits";
import { usePullScope, useRefresh, useSetPage } from "@/features/github/pull/context";
import type { BodyBy, PullRewrite } from "@/features/github/pull/types";
import { Markdown } from "@/lib/markdown";
import { pageTime } from "@/lib/time";
import { plainStart, withoutSignature } from "./change-view";

/*
 * What a change is for, in its own words. The page says the first paragraph, three lines at most; the
 * rest, who wrote it, and changing it come with "Read more" or from the change's menu.
 */

export type AboutMode = { kind: "start" } | { kind: "whole" } | { kind: "edit"; text: string } | { kind: "rewriting" } | { kind: "rewritten"; rewrite: PullRewrite };

/** "Otterflo wrote this from the run and the diff", "Edited by Sam Taylor". */
export function writtenBy(by: BodyBy): string {
  const agent = by.agent?.name ?? null;
  const name = by.name ?? "Someone";
  switch (by.source) {
    case "opened":
      return "Otterflo wrote this from what it changed";
    case "summary":
      return `From what ${agent ?? by.name ?? "the agent"} said it did`;
    case "agent":
      return `${agent ?? name} wrote this`;
    case "ai":
      return `Rewritten with AI by ${name}`;
    case "person":
      return `Edited by ${name}`;
    case "github":
      return `${name} wrote this on GitHub`;
  }
}

/** The description. Nothing on the page without one, until somebody writes it. The menu opens its modes too, so the page holds them. */
export function ChangeAbout({ mode, onMode }: { mode: AboutMode; onMode: (mode: AboutMode) => void }) {
  const { api, where, page, now = new Date() } = usePullScope();
  const setPage = useSetPage();
  const refresh = useRefresh();
  const [instruction, setInstruction] = useState("");
  const save = useMutation({
    mutationFn: ({ body, prefer }: { body: string; prefer?: "app" }) => api.update(where.mountId, where.number, { body, ...(prefer ? { prefer } : {}) }),
    onSuccess: (next) => {
      setPage(next);
      onMode({ kind: "whole" });
      refresh(["timeline"]);
    },
  });
  const rewrite = useMutation({
    mutationFn: (words: string) => api.rewrite(where.mountId, where.number, words.trim() ? { instruction: words.trim().slice(0, 500) } : {}),
    onMutate: () => onMode({ kind: "rewriting" }),
    onSuccess: (answer) => onMode({ kind: "rewritten", rewrite: answer }),
    onError: () => onMode({ kind: "whole" }),
  });
  // Asked for from the menu: the first try goes out by itself.
  const asked = mode.kind === "rewriting" && rewrite.isIdle;
  useLayoutEffect(() => {
    if (asked) rewrite.mutate("");
  }, [asked]);

  if (mode.kind === "edit") {
    return (
      <section aria-label="Description" className="flex min-w-0 flex-col gap-2">
        <BodyField text={mode.text} onText={(text) => onMode({ kind: "edit", text })} busy={save.isPending} onSave={() => save.mutate({ body: mode.text })} onCancel={() => onMode({ kind: "start" })} />
        <WriteError error={save.error} action="Save" onThroughApp={() => save.mutate({ body: mode.text, prefer: "app" })} />
        <div className="flex justify-end gap-1.5">
          <Button variant="ghost" disabled={save.isPending} onClick={() => onMode({ kind: "start" })}>
            Cancel
          </Button>
          <Button variant="outline" loading={save.isPending} onClick={() => save.mutate({ body: mode.text })}>
            Save
          </Button>
        </div>
      </section>
    );
  }
  if (mode.kind === "rewriting") {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner variant="current" className="size-4" />
        Rewriting the description…
      </p>
    );
  }
  if (mode.kind === "rewritten") {
    const { body } = mode.rewrite;
    const again = () => rewrite.mutate(instruction);
    return (
      <section aria-label="Description" className="flex min-w-0 flex-col gap-3 rounded-xl border border-line-raised bg-card px-4 pt-3.5 pb-3">
        <Markdown text={body} reading className="wrap-anywhere" />
        <WriteError error={save.error} action="Save" onThroughApp={() => save.mutate({ body, prefer: "app" })} />
        <form
          onSubmit={(event) => {
            event.preventDefault();
            again();
          }}
          className="flex flex-wrap items-center gap-1.5"
        >
          <Input
            aria-label="What to change in it"
            placeholder="What to change in it"
            value={instruction}
            maxLength={500}
            disabled={save.isPending}
            onChange={(event) => setInstruction(event.target.value)}
            className="min-w-40 flex-1"
          />
          <Button type="submit" variant="ghost" disabled={save.isPending}>
            Try again
          </Button>
          <Button variant="ghost" disabled={save.isPending} onClick={() => onMode({ kind: "start" })}>
            Cancel
          </Button>
          <Button variant="outline" loading={save.isPending} onClick={() => save.mutate({ body })}>
            Use it
          </Button>
        </form>
      </section>
    );
  }

  const whole = withoutSignature(page.body);
  const start = plainStart(page.body);
  const failed = rewrite.error ? <p className="text-xs text-destructive">{errorText(rewrite.error)}</p> : null;
  if (!whole) return failed;
  if (mode.kind === "start" && start) return <Start text={start} more={start !== whole.replace(/\s+/g, " ")} onMore={() => onMode({ kind: "whole" })} />;
  if (mode.kind === "start") {
    return (
      <button type="button" onClick={() => onMode({ kind: "whole" })} className="self-start rounded-sm text-sm text-link outline-none hover:underline focus-visible:underline">
        Read the description
      </button>
    );
  }
  const by = page.bodyBy;
  return (
    <section aria-label="Description" className="flex min-w-0 flex-col gap-2">
      <Markdown text={whole} reading className="wrap-anywhere" />
      {failed}
      <div className="flex min-h-7 flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-muted-foreground">
        {by ? <span className="mr-1.5">{[writtenBy(by), pageTime(by.at, now)].filter(Boolean).join(" · ")}</span> : null}
        {page.viewer.can.edit?.allowed ? (
          <Button variant="ghost" onClick={() => onMode({ kind: "edit", text: page.body })}>
            Edit
          </Button>
        ) : null}
        {page.viewer.can.rewrite?.allowed ? (
          <Button variant="ghost" onClick={() => rewrite.mutate("")}>
            Rewrite with AI
          </Button>
        ) : null}
        <Button variant="ghost" onClick={() => onMode({ kind: "start" })}>
          Show less
        </Button>
      </div>
    </section>
  );
}

/** Three lines at most, and "Read more" when that isn't all of it. */
function Start({ text, more, onMore }: { text: string; more: boolean; onMore: () => void }) {
  const lines = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = lines.current;
    if (!element) return;
    const look = () => setCut(element.scrollHeight > element.clientHeight + 1);
    look();
    const watcher = new ResizeObserver(look);
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [text]);
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <p ref={lines} dir="auto" className="line-clamp-3 max-w-full text-[15px] leading-[22px] wrap-anywhere text-foreground">
        {text}
      </p>
      {more || cut ? (
        <button type="button" onClick={onMore} className="rounded-sm text-xs text-link outline-none hover:underline focus-visible:underline">
          Read more
        </button>
      ) : null}
    </div>
  );
}

function BodyField({ text, onText, busy, onSave, onCancel }: { text: string; onText: (text: string) => void; busy: boolean; onSave: () => void; onCancel: () => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => (field.current ? growWithWords(field.current) : undefined), [text]);
  const onKeyDown = (event: KeyboardEvent) => {
    const saves = event.key === "Enter" && (event.metaKey || event.ctrlKey);
    if ((!saves && event.key !== "Escape") || composing(event.nativeEvent)) return;
    // The field's own keys: on the page around it ⌘↵ merges.
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    if (saves) onSave();
    else onCancel();
  };
  return (
    <textarea
      ref={field}
      autoFocus
      dir="auto"
      aria-label="Description"
      value={text}
      maxLength={60_000}
      readOnly={busy}
      onChange={(event) => onText(event.target.value)}
      onKeyDownCapture={onKeyDown}
      className="block field-sizing-content min-h-40 w-full resize-none rounded-[10px] border border-input bg-field px-3 py-2.5 text-sm leading-5 text-foreground outline-none focus-visible:border-border-focus"
    />
  );
}
