import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Alert, AlertDescription } from "@otterflo/ui/components/alert";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { AlertCircleIcon, Cancel01Icon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { meQuery, useCreateWorkspace, useInvite } from "@/lib/api/queries";
import { homeWorkspace } from "@/features/workspaces/last-workspace";
import { at, pathIn } from "@/lib/links";
import type { InvitationRole } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { failureText } from "@/lib/http/failure-text";
import { GuestFrame, SHEET, SheetHead } from "@/features/auth/guest-frame";
import { WorkspaceAvatar } from "@/shell/workspace-avatar";
import { addEmails, slugify, slugProblem } from "./workspace-form";

const ROLES: Record<InvitationRole, string> = { member: "Member", admin: "Admin" };

/**
 * W02, "Create your workspace": name it (the slug follows the name unless changed), then invite
 * the team, which is optional. The API creates the workspace with its General team folder and
 * makes it the active one; the first run (W03) follows.
 */
export function CreateWorkspacePage() {
  const navigate = useNavigate();
  const me = useQuery(meQuery());
  const create = useCreateWorkspace();
  const invite = useInvite();
  const current = me.data ? homeWorkspace(me.data) : null;

  const [name, setName] = useState("");
  const [customSlug, setCustomSlug] = useState<string | null>(null);
  const [editingSlug, setEditingSlug] = useState(false);
  const [emails, setEmails] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [role, setRole] = useState<InvitationRole>("member");
  const [errors, setErrors] = useState<Partial<Record<"name" | "slug" | "invite" | "form", string>>>({});
  const inviteInput = useRef<HTMLInputElement>(null);

  const named = name.trim().length > 0;
  const slug = customSlug ?? slugify(name);
  const busy = create.isPending || invite.isPending;

  function addTyped(value = typed): string[] {
    const { emails: next, rejected } = addEmails(emails, value);
    setEmails(next);
    setTyped(rejected.join(" "));
    setErrors((previous) => ({ ...previous, invite: rejected.length ? `“${rejected[0]}” isn't an email address.` : undefined }));
    return next;
  }

  async function submit(withInvites: boolean) {
    const trimmed = name.trim();
    if (!trimmed) {
      setErrors({ name: "Name your workspace." });
      return;
    }
    if (customSlug !== null) {
      const problem = slugProblem(customSlug);
      if (problem) {
        setErrors({ slug: problem });
        setEditingSlug(true);
        return;
      }
    }
    const invitees = withInvites ? addTyped() : [];
    setErrors({});
    try {
      const workspace = await create.mutateAsync({ name: trimmed, slug: customSlug ?? undefined });
      if (invitees.length > 0) {
        const results = await invite.mutateAsync({
          workspaceId: workspace.id,
          invitations: invitees.map((email) => ({ email, role })),
        });
        const failed = invitees.filter((_, index) => results[index]?.status === "rejected");
        if (failed.length > 0) {
          toast.warning(failed.length === 1 ? `Couldn't invite ${failed[0]}` : `Couldn't invite ${failed.length} people`, {
            description: "Invite them from Settings, under Members.",
          });
        } else {
          toast.success(invitees.length === 1 ? `Invited ${invitees[0]}` : `Invited ${invitees.length} people`);
        }
      }
      void navigate({ to: pathIn(workspace.slug, at.home()), search: {} });
    } catch (error) {
      if (isApiError(error, "conflict")) {
        setEditingSlug(true);
        setErrors({ slug: `“${slug}” is taken. Try another.` });
      } else {
        setErrors({ form: failureText(error, "Couldn't create the workspace. Try again.") });
      }
    }
  }

  return (
    <GuestFrame
      title="Create your workspace"
      width={440}
      account
      footer={
        current ? (
          <Link to={pathIn(current.slug, at.home())} search={{}} className="font-medium text-link hover:underline">
            Back to {current.name}
          </Link>
        ) : null
      }
    >
      <ShortcutScope page className="w-full">
        <form
          noValidate
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void submit(true);
          }}
          className={SHEET}
        >
          <div className="flex flex-col px-5 pt-5 pb-2 sm:px-8 sm:pt-8">
            <SheetHead className="pb-[22px]" />
            {errors.form ? (
              <Alert
                variant="destructive"
                className="mb-4"
                icon={<HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.5} aria-hidden />}
              >
                <AlertDescription className="text-destructive">{errors.form}</AlertDescription>
              </Alert>
            ) : null}

            <Step marker={named ? "done" : 1} line title="Name it" titleId="step-name" className="pb-[26px]">
              <div
                className={cn(
                  "flex h-8 items-center gap-2.5 rounded-lg border border-input bg-field pr-3 pl-[7px] transition-colors has-[input:focus-visible]:border-border-focus",
                  errors.name && "border-destructive",
                )}
              >
                {named ? (
                  <WorkspaceAvatar name={name} className="text-xs leading-[14px]" />
                ) : (
                  <span aria-hidden className="size-5 shrink-0 rounded-[5px] border border-dashed border-border-focus/60" />
                )}
                <input
                  aria-labelledby="step-name"
                  autoFocus
                  autoComplete="organization"
                  placeholder="Acme"
                  value={name}
                  aria-invalid={errors.name ? true : undefined}
                  onChange={(event) => {
                    setName(event.target.value);
                    if (errors.name) setErrors((previous) => ({ ...previous, name: undefined }));
                  }}
                  className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
              <FieldError>{errors.name}</FieldError>
              {named && !editingSlug ? (
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  Slug <span className="text-foreground">{slug}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomSlug(slug);
                      setEditingSlug(true);
                    }}
                    className="ml-1 font-medium text-link hover:underline focus-visible:underline focus-visible:outline-none"
                  >
                    Change
                  </button>
                </p>
              ) : null}
              {editingSlug ? (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">Slug</span>
                    <Input
                      aria-label="Slug"
                      value={customSlug ?? ""}
                      aria-invalid={errors.slug ? true : undefined}
                      onChange={(event) => {
                        setCustomSlug(event.target.value.toLowerCase());
                        if (errors.slug) setErrors((previous) => ({ ...previous, slug: undefined }));
                      }}
                      className="w-56"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setCustomSlug(null);
                        setEditingSlug(false);
                        setErrors((previous) => ({ ...previous, slug: undefined }));
                      }}
                    >
                      Use the name
                    </Button>
                  </div>
                  <FieldError>{errors.slug}</FieldError>
                </div>
              ) : null}
            </Step>

            <Step
              marker={2}
              active={named}
              title="Invite your team"
              titleId="step-invite"
              aside={<span className="text-xs text-muted-foreground">Optional</span>}
              className="pb-4"
            >
              <div
                onClick={() => inviteInput.current?.focus()}
                className={cn(
                  "flex min-h-16 cursor-text flex-wrap content-start items-center gap-[5px] rounded-lg border border-input bg-field p-[5px] transition-colors has-[input:focus-visible]:border-border-focus",
                  errors.invite && "border-destructive",
                )}
              >
                {emails.map((email) => (
                  <span
                    key={email}
                    className="flex h-[22px] items-center gap-[5px] rounded-sm border border-border bg-muted pr-[5px] pl-[3px] text-xs"
                  >
                    <span
                      aria-hidden
                      className="flex size-4 items-center justify-center rounded-full border border-border bg-background text-[9px] leading-[10px] font-semibold"
                    >
                      {email.charAt(0).toUpperCase()}
                    </span>
                    {email}
                    <button
                      type="button"
                      aria-label={`Remove ${email}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        setEmails(emails.filter((item) => item !== email));
                      }}
                      className="flex items-center rounded-[3px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
                    >
                      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} className="size-3" />
                    </button>
                  </span>
                ))}
                <input
                  ref={inviteInput}
                  aria-labelledby="step-invite"
                  type="email"
                  multiple
                  autoComplete="off"
                  placeholder={emails.length === 0 ? "sam@acme.example, dana@acme.example" : undefined}
                  value={typed}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (/[\s,;]$/.test(value)) addTyped(value);
                    else setTyped(value);
                  }}
                  onPaste={(event) => {
                    const pasted = event.clipboardData.getData("text");
                    if (!/[\s,;]/.test(pasted.trim())) return;
                    event.preventDefault();
                    addTyped(`${typed} ${pasted}`);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && typed.trim()) {
                      event.preventDefault();
                      addTyped();
                    } else if (event.key === "Backspace" && !typed && emails.length > 0) {
                      setEmails(emails.slice(0, -1));
                    }
                  }}
                  onBlur={() => {
                    if (typed.trim()) addTyped();
                  }}
                  className="h-[22px] min-w-40 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
              <FieldError>{errors.invite}</FieldError>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">Invite as</span>
                <Select value={role} onValueChange={(value) => setRole(value as InvitationRole)} items={ROLES}>
                  <SelectTrigger aria-label="Invite as">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="member">Member</SelectItem>
                    <SelectItem value="admin">Admin</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </Step>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3.5 sm:px-8">
            <Button
              type="button"
              variant="ghost"
              size="lg"
              shortcut="escape"
              disabled={!named || busy}
              onClick={() => void submit(false)}
              className="max-sm:h-11"
            >
              Skip for now
            </Button>
            <Button type="submit" size="lg" shortcut="mod+enter" disabled={!named} loading={busy} className="max-sm:h-11">
              Create workspace
            </Button>
          </div>
        </form>
      </ShortcutScope>
    </GuestFrame>
  );
}

/** One numbered step: a 22px marker (the main color while open, a check when done) and its content. */
function Step({
  marker,
  active = true,
  line = false,
  title,
  titleId,
  aside,
  className,
  children,
}: {
  marker: number | "done";
  active?: boolean;
  line?: boolean;
  title: string;
  titleId: string;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex gap-3.5">
      <div className="flex w-[22px] shrink-0 flex-col items-center gap-1.5">
        {marker === "done" ? (
          <span className="flex size-[22px] items-center justify-center rounded-full bg-tag-green text-tag-green-foreground">
            <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.25} aria-label="Done" className="size-3.5" />
          </span>
        ) : (
          <span
            className={cn(
              "flex size-[22px] items-center justify-center rounded-full text-xs leading-[14px] font-semibold",
              active ? "bg-primary text-primary-foreground" : "border border-border bg-muted text-muted-foreground",
            )}
          >
            {marker}
          </span>
        )}
        {line ? <span aria-hidden className="w-px flex-1 bg-border" /> : null}
      </div>
      <div className={cn("flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5", className)}>
        <div className="flex items-center justify-between">
          <span id={titleId} className="text-sm font-semibold">
            {title}
          </span>
          {aside}
        </div>
        {children}
      </div>
    </div>
  );
}
