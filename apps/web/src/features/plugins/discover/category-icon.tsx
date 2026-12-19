import { cn } from "@otterflo/ui/lib/utils";
import type { DiscoverCategory } from "./marketplace";

/*
 * Discover's category icons (P12): small line icons on the 24 grid, drawn in the text's color, so
 * they are gray in the list and blue when the category is selected.
 */
const LINES: Record<DiscoverCategory, React.ReactNode> = {
  all: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" strokeLinejoin="round" />,
  lookups: (
    <>
      <circle cx="10.5" cy="11.5" r="6" />
      <path d="M15 16l5 5M18.5 3v4M16.5 5h4" strokeLinecap="round" />
    </>
  ),
  communication: <path d="M4 5h16v11H9l-5 4z" strokeLinejoin="round" />,
  sales_crm: <path d="M3 5h18l-7 8v6l-4-2v-4z" strokeLinejoin="round" />,
  marketing: <path d="M4 10v4h3l7 4V6L7 10zM17 9a4 4 0 0 1 0 6" strokeLinecap="round" strokeLinejoin="round" />,
  projects_tasks: <path d="M10 6h10M10 12h10M10 18h10M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" strokeLinecap="round" strokeLinejoin="round" />,
  files_documents: <path d="M6 3h8l4 4v14H6zM14 3v4h4" strokeLinejoin="round" />,
  customer_support: <path d="M4 15v-3a8 8 0 0 1 16 0v3M4 15h3v5H4zM17 15h3v5h-3z" strokeLinejoin="round" />,
  payments: <path d="M3 6h18v13H3zM3 10h18M7 15h4" strokeLinecap="round" strokeLinejoin="round" />,
  finance_accounting: <path d="M4 20h16M7 16v-5M12 16V7M17 16V9" strokeLinecap="round" />,
  developer_tools: <path d="M8 7l-5 5 5 5M16 7l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />,
  data_analytics: (
    <>
      <path d="M12 3a9 9 0 1 0 9 9h-9z" strokeLinejoin="round" />
      <path d="M15 3.5A9 9 0 0 1 20.5 9H15z" strokeLinejoin="round" />
    </>
  ),
  design: (
    <>
      <path d="M12 3l7 8-7 10-7-10zM12 3v7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  hr_recruiting: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M18 8v6M15 11h6" strokeLinecap="round" />
    </>
  ),
  other: (
    <>
      <circle cx="6" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="18" cy="12" r="1.5" />
    </>
  ),
};

export function CategoryIcon({ category, className }: { category: DiscoverCategory; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden data-category-icon={category} className={cn("size-[13px] shrink-0", className)}>
      {LINES[category]}
    </svg>
  );
}
