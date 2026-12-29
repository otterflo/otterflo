import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Alert02Icon, Download04Icon, GoogleIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { OutLink } from "@/features/cloud/cloud-bits";
import { SettingsRow } from "@/features/settings/settings-page";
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
  const step = (description: ReactNode, control: ReactNode) => (
    <SettingsRow
      icon={mark ? <AgentLogo agent={{ id: ANTIGRAVITY_ID, logo: ANTIGRAVITY_ID }} size={20} /> : undefined}
      label={row.title}
      description={description}
      height={52}
      controlWidth="auto"
      textWidth={280}
    >
      {control}
    </SettingsRow>
  );

  if (row.step === "off") {
    return notice
      ? step(
          <span role="note" className="flex items-start gap-1.5 pt-0.5 text-foreground">
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span>{ANTIGRAVITY_NOTICE}</span>
          </span>,
          <span className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => setNotice(false)}>
              Cancel
            </Button>
            <Button variant="outline" loading={pending === "turnOn"} disabled={off || !actions.turnOn} onClick={() => call("turnOn", actions.turnOn)}>
              Turn on
            </Button>
          </span>,
        )
      : step(
          row.detail,
          <Button variant="outline" disabled={off || !actions.turnOn} onClick={() => setNotice(true)}>
            Turn on…
          </Button>,
        );
  }

  if (row.step === "install") {
    const installing = row.installing || pending === "install";
    return step(
      row.detail,
      <Button variant="outline" loading={installing} disabled={off || !actions.install} onClick={() => call("install", actions.install)}>
        <HugeiconsIcon icon={Download04Icon} strokeWidth={1.75} data-icon="inline-start" />
        {installing ? "Installing…" : row.action}
      </Button>,
    );
  }

  if (!row.code) {
    return step(
      row.detail,
      <Button variant="outline" loading={row.busy || pending === "signIn"} disabled={off || !actions.signIn} onClick={() => call("signIn", actions.signIn)}>
        <HugeiconsIcon icon={GoogleIcon} strokeWidth={1.75} data-icon="inline-start" />
        {row.action}
      </Button>,
    );
  }

  const verifying = row.state === "verifying" || pending === "code";
  const typed = code.trim();
  return step(
    <>
      {row.detail}
      <form
        className="mt-2 mb-1 flex flex-wrap items-center gap-2"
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
          readOnly={verifying}
          placeholder="Paste the code"
          aria-label="The code Google shows"
          autoComplete="off"
          spellCheck={false}
          className="w-[260px] max-w-full"
        />
        <Button type="submit" variant="outline" loading={verifying} disabled={!typed || off || !actions.sendCode}>
          Finish sign-in
        </Button>
        <Button type="button" variant="ghost" disabled={pending !== null || !actions.cancelSignIn} onClick={() => call("cancel", actions.cancelSignIn)}>
          Cancel
        </Button>
      </form>
    </>,
    row.url ? <OutLink href={row.url}>Open the page again</OutLink> : null,
  );
}
