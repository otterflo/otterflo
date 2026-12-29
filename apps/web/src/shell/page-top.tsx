import type { ReactNode } from "react";
import { PageHeader } from "@otterflo/ui/components/page-header";
import { LeadingPanelToggle, useLeadingPadding, WindowControlsSlot, windowDragRegion } from "./window-chrome";

/**
 * A page's top row in the app: the shared header with the window in it. In the Otterflo app it moves
 * the window and stays clear of its buttons, at the window's left edge it holds the side panel's
 * button while that is hidden, and it ends with what every page has for the chat beside it: a button
 * that brings one, or × for the page (features/chats/beside/page-tools.tsx).
 */
export function PageTop({
  children,
  actions,
  className,
}: {
  /** Where you are: `Crumbs`, or the page's own name. */
  children: ReactNode;
  /** What the page needs at the right, before the chat's part. */
  actions?: ReactNode;
  className?: string;
}) {
  const paddingLeft = useLeadingPadding(16);
  return (
    <PageHeader
      {...windowDragRegion()}
      className={className}
      style={{ paddingLeft }}
      actions={
        <>
          {actions}
          <WindowControlsSlot />
        </>
      }
    >
      <LeadingPanelToggle />
      {children}
    </PageHeader>
  );
}
