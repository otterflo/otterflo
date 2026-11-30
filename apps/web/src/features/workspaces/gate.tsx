import { lazy, Suspense } from "react";
import { AppFrame } from "@/shell/app-frame";
import type { WorkspaceAddress } from "./api";

/** What `/w/{slug}` turned out to be for this person (router.tsx, resolveWorkspace). */
export type WorkspaceGate =
  | { kind: "member"; workspaceId: string }
  | { kind: "outsider"; address: WorkspaceAddress }
  | { kind: "missing"; slug: string };

const AddressPage = lazy(() => import("./address-page").then((module) => ({ default: module.WorkspaceAddressPage })));

/** The workspace's frame for its members; for anyone else, W89 (or W89c, no workspace here). */
export function WorkspaceGateView({ gate }: { gate: WorkspaceGate }) {
  if (gate.kind === "member") return <AppFrame workspaceId={gate.workspaceId} />;
  return (
    <Suspense fallback={null}>
      <AddressPage gate={gate} />
    </Suspense>
  );
}
