import { useQuery } from "@tanstack/react-query";
import { Spinner } from "@otterflo/ui/components/spinner";
import { isApiError } from "@/lib/http/errors";
import { resumeQuery } from "./api";
import { CreateWorkspacePage } from "./create-workspace";
import { OnboardingPage } from "./onboarding-page";

/** `/onboarding`: the stepped flow, or W02's form on an API without onboarding. */
export function OnboardingRoute() {
  const resume = useQuery({ ...resumeQuery(), retry: (count, error) => !isApiError(error, "not_found") && count < 2 });
  if (resume.isError && isApiError(resume.error, "not_found")) return <CreateWorkspacePage />;
  if (resume.isPending) {
    return (
      <main aria-busy="true" className="flex min-h-svh items-center justify-center bg-background">
        <Spinner variant="current" className="text-muted-foreground" />
      </main>
    );
  }
  return <OnboardingPage />;
}
