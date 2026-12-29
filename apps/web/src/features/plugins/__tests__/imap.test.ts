import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { applyLookup, checksFromError, checkTitle, emptyImapDraft, guessSmtpHost, imapBody, imapProblems, lookupDomain, lookupLine, sendingLine, verdict } from "../imap";
import type { MailLookup } from "../types";

const draft = {
  ...emptyImapDraft("workspace"),
  usedBy: [{ teamId: "t-sales", name: "Sales", folder: null }],
  host: " imap.acme.example ",
  username: "sales@acme.example",
  password: "abcd efgh ijkl mnop",
};

describe("the IMAP form", () => {
  it("guesses the sending server from the incoming one", () => {
    expect(guessSmtpHost("imap.acme.example")).toBe("smtp.acme.example");
    expect(guessSmtpHost("mail.acme.example")).toBe("mail.acme.example");
    expect(sendingLine(draft)).toBe("smtp.acme.example · 465 · same username and password");
  });

  it("sends the email as the login, the guessed SMTP server, and who can use it", () => {
    expect(imapBody(draft, true)).toEqual({
      owner: "workspace",
      usedBy: [{ teamId: "t-sales", folder: null }],
      email: "sales@acme.example",
      password: "abcd efgh ijkl mnop",
      imap: { host: "imap.acme.example", port: 993, security: "tls" },
      smtp: { host: "smtp.acme.example", port: 465, security: "tls" },
      dryRun: true,
    });
    const mine = imapBody({ ...draft, owner: "me", security: "starttls", port: "143", smtp: { host: "smtp.acme.example", port: "587", security: "starttls" } }, false);
    expect(mine).not.toHaveProperty("usedBy");
    expect(mine).toMatchObject({ owner: "me", imap: { port: 143, security: "starttls" }, smtp: { port: 587, security: "starttls" }, dryRun: false });
  });

  it("says what's missing before a test", () => {
    expect(imapProblems(draft)).toEqual({});
    expect(imapProblems({ ...emptyImapDraft("workspace"), port: "99999" })).toEqual({
      host: "Add the incoming server.",
      port: "A port from 1 to 65535.",
      username: expect.stringContaining("email address"),
      password: "Paste the app password.",
      usedBy: "Pick a team folder.",
    });
    expect(imapProblems({ ...draft, password: "naïve" }).password).toBe("That doesn't look like an app password.");
  });

  it("puts the three checks and the verdict in words", () => {
    expect(checkTitle({ id: "sign_in", ok: true })).toBe("Signed in");
    expect(checkTitle({ id: "inbox", ok: true })).toBe("Found the inbox");
    expect(checkTitle({ id: "send", ok: true })).toBe("Can send");
    expect(checkTitle({ id: "sign_in", ok: false })).toBe("Couldn't sign in");
    expect(checkTitle({ id: "send", ok: null })).toBe("Send");
    expect(verdict(null)).toEqual({ tone: "muted", text: "Not tested yet" });
    expect(verdict({ ok: true, checks: [] })).toEqual({ tone: "success", text: "All good" });
    expect(
      verdict({
        ok: false,
        checks: [
          { id: "sign_in", ok: false, detail: "imap.acme.example", problem: "Wrong password for sales@acme.example." },
          { id: "inbox", ok: null, detail: null, problem: null },
        ],
      }),
    ).toEqual({ tone: "destructive", text: "Wrong password for sales@acme.example." });
  });

  it("reads the checks a failed Connect answers with", () => {
    const checks = [{ id: "sign_in", ok: false, detail: "imap.acme.example", problem: "Port 993 on imap.acme.example is closed." }];
    const error = new ApiError("api", 400, "invalid", "A check failed.", { error: { code: "invalid", message: "A check failed.", reason: "unreachable", checks } });
    expect(checksFromError(error)).toEqual({ ok: false, checks });
    expect(checksFromError(new ApiError("api", 400, "invalid", "Bad"))).toBeNull();
    expect(checksFromError(new Error("network"))).toBeNull();
  });
});

describe("the lookup of a mailbox's servers", () => {
  const found = (overrides: Partial<MailLookup> = {}): MailLookup => ({
    email: "sales@acme.example",
    from: "cloud",
    route: "imap",
    provider: null,
    useProvider: null,
    source: "ispdb",
    imap: { host: "imap.acme.example", port: 993, security: "tls" },
    smtp: { host: "smtp.acme.example", port: 465, security: "tls" },
    auth: { kind: "password", helpUrl: null, steps: [] },
    ...overrides,
  });

  it("looks up whole addresses only", () => {
    expect(lookupDomain("sales@Acme.Example")).toBe("acme.example");
    expect(lookupDomain("sales@acme")).toBeNull();
    expect(lookupDomain("sales")).toBeNull();
  });

  it("fills the incoming server, and the sending one only when it isn't the guess", () => {
    const draft = { ...emptyImapDraft("me"), username: "sales@acme.example" };
    expect(applyLookup(draft, found())).toMatchObject({ host: "imap.acme.example", port: "993", security: "tls", smtp: null });
    const icloud = applyLookup(draft, found({ imap: { host: "imap.mail.me.com", port: 993, security: "tls" }, smtp: { host: "smtp.mail.me.com", port: 587, security: "starttls" } }));
    expect(icloud.smtp).toEqual({ host: "smtp.mail.me.com", port: "587", security: "starttls" });
    expect(applyLookup(draft, found({ route: "use_oauth", imap: null }))).toBe(draft);
  });

  it("says what it filled in and from where, what to connect instead, or that it found nothing", () => {
    expect(lookupLine(found())).toEqual({ tone: "found", text: "Filled in from Thunderbird’s list", help: null, appPassword: false });
    const fastmail = lookupLine(found({ from: "server", provider: "Fastmail", source: "preset", auth: { kind: "app_password", helpUrl: "https://help.fastmail.example/app-passwords", steps: [] } }));
    expect(fastmail).toEqual({ tone: "found", text: "Filled in Fastmail’s settings, from Otterflo’s list", help: "https://help.fastmail.example/app-passwords", appPassword: true });
    expect(lookupLine(found({ source: "guess" })).text).toBe("Filled in from a guess, so test it");
    expect(lookupLine(found({ route: "use_oauth", provider: "Gmail", useProvider: "gmail", imap: null }))).toMatchObject({ tone: "instead", text: "Gmail mailboxes connect with their own sign-in. Connect Gmail instead." });
    // No sign-in offered here (the connect service doesn't have the provider): the lookup's own words, nothing to connect instead.
    const steps = ["Microsoft mailboxes no longer take passwords over IMAP: they connect only with Microsoft’s own sign-in."];
    expect(lookupLine(found({ route: "use_oauth", provider: "Microsoft", useProvider: null, imap: null, smtp: null, auth: { kind: "password", helpUrl: null, steps } }))).toEqual({ tone: "none", text: steps[0], help: null, appPassword: false });
    expect(lookupLine(found({ route: "unsupported", imap: null, smtp: null, source: null })).text).toBe("No settings found for acme.example. Your mail provider’s help pages list its IMAP server.");
    expect(lookupLine(found({ route: "unsupported", provider: "Proton Mail", imap: null, auth: { kind: "password", helpUrl: null, steps: ["Proton Mail needs Bridge."] } })).text).toBe("Proton Mail needs Bridge.");
  });
});
