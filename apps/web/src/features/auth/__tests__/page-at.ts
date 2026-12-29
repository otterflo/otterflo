import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider, type QueryKey } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { vi } from "vitest";

/** A page as it is first drawn at an address, with what the server has said by then: an `Error` is a call that failed. `text` is what somebody reads. */
export async function pageAt(address: string, page: () => ReactNode, answers: ReadonlyArray<readonly [QueryKey, unknown]> = []) {
  vi.stubGlobal("window", { location: { origin: "https://app.acme.example", pathname: address.split("?")[0], search: "" } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const [queryKey, answer] of answers) {
    if (answer instanceof Error) await queryClient.prefetchQuery({ queryKey, queryFn: () => Promise.reject(answer) });
    else queryClient.setQueryData(queryKey, answer);
  }
  const root = createRootRoute();
  const router = createRouter({
    routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: "$", component: page })]),
    history: createMemoryHistory({ initialEntries: [address] }),
  });
  await router.load();
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client: queryClient }, createElement(RouterProvider, { router } as never)));
  const text = html
    .replace(/<style.*?<\/style>/gs, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  return { html, text };
}
