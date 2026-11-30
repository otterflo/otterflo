import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Alert02Icon, ArrowUpRight01Icon, Download04Icon, GoogleIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { AgentLogo } from "@/lib/agents";
import { ANTIGRAVITY_ID, ANTIGRAVITY_NOTICE, type AntigravityRow } from "./mac-runs";

/*
 * D19's Antigravity row (Google's `agy`, on the person's own Google plan, for chats they type),
 * under the card's title like the Install rows: Turn on… with the notice inline, then Install
 * (the pinned `agy`, with its download's percent), then Sign in with Google and the code Google
 * shows. Once signed in it is a "Runs with" line instead (mac-runs-card.tsx).
 */

/** The bridge calls the row makes, each done when the app answers; one left out is an app without it, and its button is off. */
export interface AntigravityActions {
  turnOn?: () => Promise<void>;
  install?: () => Promise<void>;
  signIn?: () => Promise<void>;
  sendCode?: (code: string) => Promise<void>;
  cancelSignIn?: () => Promise<void>;
}

type Pending = "turnOn" | "install" | "signIn" | "code" | "cancel";

function Words({ title, mark, children }: { title: string; mark: boolean; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-foreground">
        {mark ? <AgentLogo agent={{ id: ANTIGRAVITY_ID, logo: ANTIGRAVITY_ID }} size={14} /> : null}
        {title}
      </span>
      {children}
    </div>
  );
}

const ROW = "flex items-center gap-3 border-t border-border py-3 pr-4 pl-[58px]";

export function AntigravitySetupRow({
  row,
  mark,
  busy,
  actions,
}: {
  row: AntigravityRow;
  /** Its mark beside the title, when the card has more than one such row. */
  mark: boolean;
  /** Another call to the app is going on. */
  busy: boolean;
  actions: AntigravityActions;
}) {
  const [notice, setNotice] = useState(false);
  const [code, setCode] = useState("");
  // The call going on, so its button is busy before the app's state says so.
  const [pending, setPending] = useState<Pending | null>(null);
  const call = (which: Pending, action: (() => Promise<void>) | undefined) => {
    if (!action || pending) return;
    setPending(which);
    void action().finally(() => setPending(null));
  };
  const off = busy || pending !== null;

  if (row.step === "off") {
    return (
      <div className={ROW}>
        <Words title={row.title} mark={mark}>
          {notice ? (
            <span role="note" className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="mt-px size-3.5 shrink-0 text-warning" />
              <span>{ANTIGRAVITY_NOTICE}</span>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">{row.detail}</span>
          )}
        </Words>
        {notice ? (
          <span className="flex shrink-0 items-center gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => setNotice(false)}>
              Cancel
            </Button>
            <Button size="sm" loading={pending === "turnOn"} disabled={off || !actions.turnOn} onClick={() => call("turnOn", actions.turnOn)}>
              Turn on
            </Button>
          </span>
        ) : (
          <Button size="sm" variant="outline" disabled={off || !actions.turnOn} onClick={() => setNotice(true)}>
            Turn on…
          </Button>
        )}
      </div>
    );
  }

  if (row.step === "install") {
    const installing = row.installing || pending === "install";
    return (
      <div className={ROW}>
        <Words title={row.title} mark={mark}>
          <span className="text-xs text-muted-foreground">{row.detail}</span>
        </Words>
        <Button size="sm" variant={row.problem ? "outline" : "default"} disabled={off || installing || !actions.install} onClick={() => call("install", actions.install)}>
          {installing ? (
            <Spinner variant="current" data-icon="inline-start" className="size-3.5" />
          ) : (
            <HugeiconsIcon icon={Download04Icon} strokeWidth={1.75} data-icon="inline-start" />
          )}
          {installing ? "Installing…" : row.action}
        </Button>
      </div>
    );
  }

  if (!row.code) {
    const starting = row.busy || pending === "signIn";
    return (
      <div className={ROW}>
        <Words title={row.title} mark={mark}>
          <span className="text-xs text-muted-foreground">{row.detail}</span>
        </Words>
        <Button size="sm" variant={row.problem ? "outline" : "default"} disabled={off || starting || !actions.signIn} onClick={() => call("signIn", actions.signIn)}>
          {starting ? (
            <Spinner variant="current" data-icon="inline-start" className="size-3.5" />
          ) : (
            <HugeiconsIcon icon={GoogleIcon} strokeWidth={1.75} data-icon="inline-start" />
          )}
          {row.action}
        </Button>
      </div>
    );
  }

  const verifying = row.state === "verifying" || pending === "code";
  const typed = code.trim();
  return (
    <div className="flex flex-col gap-2.5 border-t border-border py-3 pr-4 pl-[58px]">
      <Words title={row.title} mark={mark}>
        <span className="text-xs text-muted-foreground">{row.detail}</span>
      </Words>
      <form
        className="flex flex-wrap items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          const send = actions.sendCode;
          if (typed && !verifying && !off && send) call("code", () => send(typed));
        }}
      >
        <Input
          autoFocus
          value={code}
          onChange={(event) => setCode(event.target.value)}
          disabled={verifying}
          placeholder="Paste the code"
          aria-label="The code Google shows"
          autoComplete="off"
          spellCheck={false}
          className="h-6 w-[260px] rounded-sm px-2 font-mono text-xs"
        />
        <Button type="submit" size="sm" disabled={!typed || verifying || off || !actions.sendCode}>
          {verifying ? <Spinner variant="current" data-icon="inline-start" className="size-3.5" /> : null}
          Finish sign-in
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={pending !== null || !actions.cancelSignIn} onClick={() => call("cancel", actions.cancelSignIn)}>
          Cancel
        </Button>
        {row.url ? (
          <a href={row.url} target="_blank" rel="noreferrer" className="ml-auto flex shrink-0 items-center gap-1 text-xs font-medium text-link hover:underline">
            Open the page again
            <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
          </a>
        ) : null}
      </form>
    </div>
  );
}
