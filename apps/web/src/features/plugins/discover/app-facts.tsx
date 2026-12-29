import { Link } from "@tanstack/react-router";
import type { Fact } from "@otterflo/ui/components/fact-list";
import { lookupsAt } from "@/features/lookups/routes";
import type { AppPage } from "../types";
import { andList, categoryInfo, connectLines, entryCategory, LOOKUP_CATEGORY_TITLES } from "./marketplace";

/** What there is to know about an app itself, for the "Details" of its page and of its accounts'. */
export function appFacts(app: AppPage): Fact[] {
  const { entry, madeBy, canAnswer } = app;
  const { who, signIn } = connectLines(app, entry.name);
  return [
    { label: "Connecting", value: `${who}. ${signIn}.` },
    { label: "Can answer", value: canAnswer.length ? <Answers app={app} /> : null },
    { label: "Made by", value: madeBy },
    { label: "Checked", value: entry.via === "direct" ? "Built into Otterflo" : "Added and checked by Otterflo" },
    { label: "Category", value: categoryInfo(entryCategory(entry)).title },
    { label: "Cost", value: entry.kind === "account" && madeBy ? `Free with your ${entry.name} plan` : "Free" },
  ];
}

/** The built-in lookups an account of the app can answer from its own data, which costs nothing. */
function Answers({ app: { canAnswer } }: { app: AppPage }) {
  const category = canAnswer[0]?.category;
  const title = category && LOOKUP_CATEGORY_TITLES[category];
  return (
    <>
      {andList(canAnswer.map((lookup) => lookup.title))}
      <span className="text-muted-foreground">, for free.</span>
      {category && title ? (
        <>
          {" "}
          Pick it in{" "}
          <Link {...lookupsAt.category(category)} className="rounded-sm text-link outline-none hover:underline focus-visible:underline">
            Built-in Lookups › {title}
          </Link>
          .
        </>
      ) : null}
    </>
  );
}
