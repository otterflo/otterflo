import type { ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { menuIcon } from "@/features/icons/drawings";
import { PageTop } from "@/shell/page-top";

/** The column a page of Code reads in. It scrolls, and its rows know its width as `@container/page`. */
export const PageColumn = ({ children }: { children: ReactNode }) => (
  <div className="@container/page flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 px-[60px] pt-9 pb-16 @max-[560px]/page:px-6 @max-[560px]/page:pt-6">{children}</div>
  </div>
);

/** What Code's lists have in common: the section's icon and the list's name in the header, and the name again over the rows. */
export function ListPage({ name, actions, children }: { name: string; /** At the right of the name. */ actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <PageTop>
        <Crumbs items={[{ icon: <ColorIcon name={menuIcon("code")} size={16} />, label: name }]} />
      </PageTop>
      <PageColumn>
        <PageTitle actions={actions}>{name}</PageTitle>
        {children}
      </PageColumn>
    </>
  );
}
