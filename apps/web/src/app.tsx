import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { ThemeProvider } from "next-themes";
import { Toaster } from "@otterflo/ui/components/sonner";
import { TooltipProvider } from "@otterflo/ui/components/tooltip";
import { errorTracking, routeFactsOf } from "@/features/error-tracking/start";
import { createQueryClient } from "@/lib/query-client";
import { createAppRouter } from "./router";

const queryClient = createQueryClient();
const router = createAppRouter(queryClient);
// Error reports say where the app was: the route's pattern and the open workspace, never the path (features/error-tracking).
errorTracking.setRoute(() => routeFactsOf(router.state.matches));

export function App() {
  return (
    // Light, dark or system (the default), stored per device; dark mode sets `.dark` on <html>.
    // next-themes' inline anti-flash script only runs in server-rendered HTML; in this
    // client-rendered app it never executes, so it is marked as data to keep React quiet.
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      scriptProps={{ type: "application/json" }}
    >
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delay={400}>
          <RouterProvider router={router} />
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
