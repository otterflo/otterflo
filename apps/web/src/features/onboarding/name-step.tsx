import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { cn } from "@otterflo/ui/lib/utils";
import { GuestFrame, SHEET, SHEET_BUTTON, SHEET_FIELD, SHEET_PADDING, SheetHead } from "@/features/auth/guest-frame";
import { queryKeys } from "@/lib/api/queries";
import { failureText } from "@/lib/http/failure-text";
import { authClient, authErrorMessage } from "@/lib/auth/auth-client";
import { onboardingKeys } from "./api";
import type { OnboardingResume } from "./types";

/** A name as Better Auth takes it: trimmed, 1 to 100 characters. */
export function nameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Enter your name.";
  if (trimmed.length > 100) return "Use at most 100 characters.";
  return null;
}

/** Saves a person's name with `POST /api/auth/update-user`, as Settings · Account does, and puts it where every page reads it. */
export async function saveName(queryClient: QueryClient, name: string): Promise<void> {
  const result = await authClient.updateUser({ name: name.trim() });
  if (result.error) throw new Error(authErrorMessage(result.error));
  queryClient.setQueryData<OnboardingResume>(onboardingKeys.resume, (resume) =>
    resume ? { ...resume, person: { ...resume.person, name: name.trim(), needsName: false } } : resume,
  );
  await queryClient.invalidateQueries({ queryKey: queryKeys.me });
}

/**
 * Right after the code: an account made with an email code has no name yet
 * (`person.needsName`), so the person says what teammates should call them.
 */
export function NameStep({ email }: { email: string }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const issue = nameProblem(name);
    setProblem(issue);
    if (issue) return;
    setBusy(true);
    try {
      await saveName(queryClient, name);
    } catch (error) {
      setProblem(failureText(error, "Couldn't save your name. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <GuestFrame
      title="What should we call you?"
      line={`You're signed in as ${email}. Teammates see your name, not your address.`}
      account
      footer="Change it any time in Settings · Account."
    >
      <ShortcutScope
        page
        render={
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          />
        }
        className={cn(SHEET, SHEET_PADDING, "gap-[18px]")}
      >
        <SheetHead />
        <Field className="gap-1.5" data-invalid={problem ? true : undefined}>
          <FieldLabel htmlFor="onboarding-name">Your name</FieldLabel>
          <Input
            id="onboarding-name"
            className={SHEET_FIELD}
            autoFocus
            autoComplete="name"
            maxLength={100}
            placeholder="Alex Morgan"
            value={name}
            aria-invalid={problem ? true : undefined}
            onChange={(event) => {
              setName(event.target.value);
              setProblem(null);
            }}
          />
          <FieldError>{problem}</FieldError>
        </Field>
        <Button type="submit" size="page" shortcut="mod+enter" className={SHEET_BUTTON} loading={busy}>
          Continue
        </Button>
      </ShortcutScope>
    </GuestFrame>
  );
}
