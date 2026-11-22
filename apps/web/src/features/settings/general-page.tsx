import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { slugProblem } from "@/features/onboarding/workspace-form";
import { useUpdateWorkspace } from "./api";
import { canManageWorkspace } from "./permissions";
import { SettingsCard, SettingsPage, SettingsRow } from "./settings-page";

type Errors = Partial<Record<"name" | "slug" | "form", string>>;

/** General: the workspace's name and slug. Owners and admins change them; members read them. */
export function GeneralPage() {
  const { workspace } = useActiveWorkspace();
  // A fresh form for each workspace, so switching never carries one's edits to another.
  return <GeneralForm key={workspace.id} />;
}

function GeneralForm() {
  const { workspace } = useActiveWorkspace();
  const manage = canManageWorkspace(workspace.role);
  const update = useUpdateWorkspace(workspace.id);
  const [name, setName] = useState(workspace.name);
  const [slug, setSlug] = useState(workspace.slug);
  const [errors, setErrors] = useState<Errors>({});
  const dirty = name.trim() !== workspace.name || slug.trim() !== workspace.slug;

  async function submit() {
    const nextName = name.trim();
    const nextSlug = slug.trim();
    const problems: Errors = {
      name: !nextName ? "Name your workspace." : nextName.length > 64 ? "Keep it to 64 characters." : undefined,
      slug: slugProblem(nextSlug) ?? undefined,
    };
    if (problems.name || problems.slug) {
      setErrors(problems);
      return;
    }
    setErrors({});
    try {
      await update.mutateAsync({
        ...(nextName !== workspace.name ? { name: nextName } : {}),
        ...(nextSlug !== workspace.slug ? { slug: nextSlug } : {}),
      });
      setName(nextName);
      setSlug(nextSlug);
      toast.success("Saved");
    } catch (error) {
      if (isApiError(error, "conflict")) setErrors({ slug: `“${nextSlug}” is taken. Try another.` });
      else setErrors({ form: error instanceof Error ? error.message : "Couldn't save. Try again." });
    }
  }

  return (
    <SettingsPage
      title="General"
      action={
        manage ? (
          <Button type="submit" form="workspace-general" shortcut="mod+enter" disabled={!dirty} loading={update.isPending}>
            Save
          </Button>
        ) : null
      }
    >
      <form
        id="workspace-general"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (manage && dirty) void submit();
        }}
        className="flex flex-col gap-2"
      >
        <SettingsCard>
          <SettingsRow
            label="Name"
            description="Shown in the switcher and on invitations."
            htmlFor="workspace-name"
            error={<FieldError>{errors.name}</FieldError>}
          >
            <Input
              id="workspace-name"
              autoComplete="organization"
              maxLength={64}
              value={name}
              disabled={!manage}
              aria-invalid={errors.name ? true : undefined}
              onChange={(event) => {
                setName(event.target.value);
                if (errors.name) setErrors((previous) => ({ ...previous, name: undefined }));
              }}
            />
          </SettingsRow>
          <SettingsRow
            label="Slug"
            description="Lowercase letters, digits and dashes."
            htmlFor="workspace-slug"
            error={<FieldError>{errors.slug}</FieldError>}
          >
            <Input
              id="workspace-slug"
              autoComplete="off"
              spellCheck={false}
              maxLength={48}
              value={slug}
              disabled={!manage}
              aria-invalid={errors.slug ? true : undefined}
              onChange={(event) => {
                setSlug(event.target.value.toLowerCase());
                if (errors.slug) setErrors((previous) => ({ ...previous, slug: undefined }));
              }}
            />
          </SettingsRow>
        </SettingsCard>
        {errors.form ? <FieldError className="px-1">{errors.form}</FieldError> : null}
        {!manage ? <p className="px-1 pt-1 text-xs text-muted-foreground">Only owners and admins can change these.</p> : null}
      </form>
    </SettingsPage>
  );
}
