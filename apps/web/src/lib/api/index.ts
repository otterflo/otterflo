import { env } from "@/env";
import { createApiClient } from "./client";

/** The app's product API client. */
export const api = createApiClient({ baseUrl: env.apiUrl });
