import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { scoreboardQuery } from "../api";
import { ScoreboardPage } from "../scoreboard-page";

async function pageAfter(error: ApiError): Promise<string> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
  await client.prefetchQuery({ queryKey: scoreboardQuery(30).queryKey, queryFn: () => Promise.reject(error) });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ScoreboardPage)));
}

describe("ScoreboardPage", () => {
  it("tells someone who may not see it why, with nothing to press", async () => {
    const html = await pageAfter(new ApiError("api", 403, "forbidden", "Only this server’s admins can see it."));
    expect(html).toContain("Only this server’s admins can see it.");
    expect(html).not.toContain("<button");
  });

  it("offers another try, and its days, when it couldn't load", async () => {
    const html = await pageAfter(new ApiError("api", 503, "unavailable", "The scoreboard is away."));
    expect(html).toContain("Try again");
    expect(html).toContain("30 days");
  });
});
