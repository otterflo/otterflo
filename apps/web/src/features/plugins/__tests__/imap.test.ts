import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { checksFromError, checkTitle, emptyImapDraft, guessSmtpHost, imapBody, imapProblems, sendingLine, verdict } from "../imap";

const draft = {
  ...emptyImapDraft("workspace"),
  usedBy: [{ teamId: "t-sales", name: "Sales", folder: null }],
  host: " imap.acme.example ",
  username: "sales@acme.example",
  password: "abcd efgh ijkl mnop",
};

describe("W123, the IMAP form", () => {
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
      usedBy: "Pick a team.",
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
