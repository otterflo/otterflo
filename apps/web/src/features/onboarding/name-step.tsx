import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { UserIcon } from "@otterflo/ui/lib/icons";
import { queryKeys } from "@/lib/api/queries";
import { authClient, authErrorMessage } from "@/lib/auth/auth-client";
import { onboardingKeys } from "./api";
import { StepFooter, StepHeading } from "./frame";
import type { OnboardingResume } from "./types";

/** A name as Better Auth takes it: trimmed, 1 to 100 characters. */
export function nameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Enter your name.";
  if (trimmed.length > 100) return "Use at most 100 characters.";
  return null;
}

/**
 * Right after the code: an account made with an email code has no name yet
 * (`person.needsName`), so the person says what teammates should call them. Saved with
 * `POST /api/auth/update-user`, as Settings · Account does.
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
      const result = await authClient.updateUser({ name: name.trim() });
      if (result.error) throw new Error(authErrorMessage(result.error));
      queryClient.setQueryData<OnboardingResume>(onboardingKeys.resume, (resume) =>
        resume ? { ...resume, person: { ...resume.person, name: name.trim(), needsName: false } } : resume,
      );
      await queryClient.invalidateQueries({ queryKey: queryKeys.me });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Couldn't save your name. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <StepHeading title="What should we call you?" subtitle={`You're signed in as ${email}. Teammates see your name, not your address.`} />
      <div className="flex flex-col gap-1.5 rounded-xl border border-border px-3.5 py-3">
        <label htmlFor="onboarding-name" className="text-sm font-medium">
          Your name
        </label>
        <Input
          id="onboarding-name"
          size="lg"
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
        {problem ? <FieldError>{problem}</FieldError> : null}
      </div>
      <StepFooter icon={UserIcon} note="Change it any time in Settings · Account.">
        <Button type="submit" size="lg" shortcut="mod+enter" loading={busy}>
          Continue
        </Button>
      </StepFooter>
    </form>
  );
}
