import { useState, type ReactNode } from "react";
import { FirstLightFileIcon } from "@otterflo/ui/components/first-light-file-icon";
import { FirstLightTeamIcon } from "@otterflo/ui/components/first-light-team-icon";
import { WorkspaceIcon } from "@otterflo/ui/components/workspace-icon";
import { ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { teamIconColor } from "@/features/icons/icon-set";
import { GROUPS } from "@/features/plugins/format";
import { ProviderTile } from "@/features/plugins/provider-tile";
import type { PluginGroup } from "@/features/plugins/types";

type Sample = {
  name: string;
  type: string;
  location: string;
  description: string;
  icon: (size: number) => ReactNode;
  provider?: "postgres" | "github";
  children?: Sample[];
};

// Local examples only. A provider, a mounted connection and a file are different objects.
const database: Sample = {
  name: "Store analytics",
  type: "Postgres connection",
  location: "Team Folders / Sales",
  description: "Sales uses this read-only connection to compare individual orders with daily and monthly totals.",
  provider: "postgres",
  icon: (size) => <ProviderTile provider="postgres" connectedDatabase size={size} />,
  children: [
    {
      name: "orders",
      type: "Table",
      location: "Sales / Store analytics",
      description: "Each row records one order, including the date, customer and total.",
      icon: (size) => <WorkspaceIcon kind="table" size={size} />,
    },
    {
      name: "daily_sales",
      type: "View",
      location: "Sales / Store analytics",
      description: "Opening this view calculates daily revenue from the latest orders.",
      icon: (size) => <WorkspaceIcon kind="view" size={size} />,
    },
    {
      name: "monthly_sales",
      type: "Materialized view",
      location: "Sales / Store analytics",
      description: "Monthly totals reflect the orders included at the last refresh.",
      icon: (size) => <WorkspaceIcon kind="materialized" size={size} />,
    },
    {
      name: "warehouse",
      type: "Foreign table",
      location: "Sales / Store analytics",
      description: "Inventory comes from the warehouse system through this Postgres table.",
      icon: (size) => <WorkspaceIcon kind="foreign" size={size} />,
    },
  ],
};

const folders: Sample[] = [
  {
    name: "Product",
    type: "Team folder",
    location: "Team Folders",
    description: "The Product team keeps its quarterly plan and storefront repository here.",
    icon: (size) => <FirstLightTeamIcon name="cube" size={size} style={{ color: teamIconColor("blue") }} />,
    children: [
      {
        name: "Q1 planning",
        type: "Project",
        location: "Team Folders / Product",
        description: "The team tracks milestones, tasks and briefs for the next storefront release.",
        icon: (size) => <FirstLightFileIcon kind="project" size={size} />,
      },
      {
        name: "storefront",
        type: "Mounted GitHub repository",
        location: "Team Folders / Product",
        description: "The Product team can browse the source code for the online store here.",
        provider: "github",
        icon: (size) => <WorkspaceIcon kind="repository" size={size} />,
      },
    ],
  },
  {
    name: "Sales",
    type: "Team folder",
    location: "Team Folders",
    description: "Sales keeps its live database connection alongside two local files from last quarter.",
    icon: (size) => <FirstLightTeamIcon name="chart" size={size} style={{ color: teamIconColor("teal") }} />,
    children: [
      database,
      {
        name: "orders.db",
        type: "Local database file",
        location: "Team Folders / Sales",
        description: "This SQLite file contains a snapshot of orders at the end of the quarter.",
        icon: (size) => <FirstLightFileIcon kind="database" size={size} />,
      },
      {
        name: "orders.csv",
        type: "CSV file",
        location: "Team Folders / Sales",
        description: "Sales exported last quarter’s orders to a spreadsheet for the planning meeting.",
        icon: (size) => <FirstLightFileIcon kind="csv" size={size} />,
      },
    ],
  },
];

const plugins: Sample[] = [
  {
    name: "GitHub",
    type: "Repository plugin",
    location: "Plugins / Connected",
    description: "The workspace uses GitHub to mount the storefront repository in Product.",
    icon: (size) => <ProviderTile provider="github" size={size} />,
  },
  {
    name: "Notion",
    type: "Workspace plugin",
    location: "Plugins / Connected",
    description: "Product uses this connection to look up customer interviews in Notion.",
    icon: (size) => <ProviderTile provider="notion" size={size} />,
  },
  {
    name: "IMAP",
    type: "Email plugin",
    location: "Plugins / Connected",
    description: "Sales uses this mailbox to find customer messages about orders.",
    icon: (size) => <ProviderTile provider="imap" size={size} />,
  },
];

const descriptions: Record<PluginGroup, string> = {
  email: "Find mailbox connections for customer correspondence and team inboxes.",
  dev_and_chat: "Browse tools for repositories, code reviews and team conversations.",
  social: "Find tools for publishing posts and tracking audience engagement.",
  ads: "Browse tools for campaigns, ad spend and performance reports.",
  analytics: "Find tools for traffic reports, conversion rates and customer behavior.",
  commerce: "Browse tools for products, orders and inventory.",
  files_and_data: "Find connections to shared documents and databases, including Notion and Postgres.",
  more: "Browse tools outside the main plugin categories.",
};

const categories: Sample[] = GROUPS.map(({ id, title }) => ({
  name: title,
  type: "Plugin category",
  location: "Plugins / Browse",
  description: descriptions[id],
  icon: (size) => <WorkspaceIcon kind={id} size={size} />,
}));

const itemStyle = "flex min-w-0 items-center gap-2 rounded-md px-2 text-[13px] hover:bg-accent focus-visible:outline-primary aria-pressed:bg-tint aria-pressed:text-tint-foreground";

function Rows({ items, selected, select }: { items: Sample[]; selected: Sample; select: (item: Sample) => void }) {
  const [closed, setClosed] = useState<string[]>([]);
  return (
    <ul>
      {items.map((item) => {
        const expanded = !closed.includes(item.name);
        return (
          <li key={item.name}>
            <div className="flex items-center">
              {item.children ? (
                <button
                  type="button"
                  className="flex h-[26px] w-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent"
                  aria-label={`${expanded ? "Collapse" : "Expand"} ${item.name}`}
                  aria-expanded={expanded}
                  onClick={() => setClosed(expanded ? [...closed, item.name] : closed.filter((name) => name !== item.name))}
                >
                  <HugeiconsIcon icon={ArrowRight01Icon} aria-hidden size={14} strokeWidth={1.5} className={expanded ? "rotate-90" : ""} />
                </button>
              ) : <span className="w-5 shrink-0" />}
              <button type="button" className={itemStyle + " h-[26px] flex-1"} aria-pressed={selected === item} onClick={() => select(item)}>
                {item.icon(16)}
                <span className="truncate">{item.name}</span>
              </button>
            </div>
            {expanded && item.children && (
              <div className="pl-4"><Rows items={item.children} selected={selected} select={select} /></div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function FirstLightWorkspace() {
  const [selected, select] = useState(database);
  return (
    <div className="@container">
      <div className="grid gap-8 @min-[640px]:grid-cols-[264px_1fr] @min-[820px]:gap-14">
        <div className="rounded-xl bg-sidebar px-2 py-5">
          <h2 className="mb-2 px-2.5 text-xs font-medium text-muted-foreground">Team Folders</h2>
          <Rows items={folders} selected={selected} select={select} />
          <h2 className="mt-6 mb-2 px-2.5 text-xs font-medium text-muted-foreground">Connected plugins</h2>
          <Rows items={plugins} selected={selected} select={select} />
        </div>
        <div className="min-w-0">
          <section aria-live="polite" aria-atomic="true" className="min-h-[210px] pt-2 pb-7">
            <p className="text-[13px] text-muted-foreground">{selected.location}</p>
            <div className="mt-5 flex items-center gap-3.5">
              {selected.icon(40)}
              <div>
                <h2 className="text-[24px] leading-8 font-semibold tracking-[-0.03em]">{selected.name}</h2>
                <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted-foreground">
                  {selected.provider && <ProviderTile provider={selected.provider} size={14} />}
                  {selected.type}
                </p>
              </div>
            </div>
            <p className="mt-5 max-w-[48ch] text-[15px] leading-6">{selected.description}</p>
          </section>
          <section className="border-t pt-6">
            <h2 className="mb-3 font-semibold">Browse plugins</h2>
            <div className="grid grid-cols-2 gap-x-2 gap-y-1">
              {categories.map((category) => (
                <button key={category.name} type="button" className={itemStyle + " h-9"} aria-pressed={selected === category} onClick={() => select(category)}>
                  {category.icon(16)}
                  <span className="truncate">{category.name}</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
