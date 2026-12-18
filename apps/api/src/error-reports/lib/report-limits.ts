// How many of the web app's error reports an API instance relays (contracts/product-api.md, "Error
// tracking"): REPORTS_PER_CLIENT a minute per client address and REPORTS_PER_INSTANCE a minute in
// all, counted in memory. Past either, reports are dropped quietly. Framework-free.
import { clientKey } from '../../common/lib/client-address.js';

export const REPORTS_PER_CLIENT = 20;
export const REPORTS_PER_INSTANCE = 600;
const WINDOW_MS = 60_000;
/** Clients remembered at once; the oldest are forgotten first. */
const MAX_CLIENTS = 10_000;

export class ReportLimits {
  private readonly clients = new Map<string, { start: number; count: number }>();
  private all = { start: 0, count: 0 };

  constructor(private readonly clock: () => number = () => Date.now()) {}

  /** Whether one more report from `ip` goes out now. */
  take(ip: string | null | undefined): boolean {
    const now = this.clock();
    if (now - this.all.start >= WINDOW_MS) this.all = { start: now, count: 0 };
    const key = clientKey(ip);
    let client = this.clients.get(key);
    if (!client || now - client.start >= WINDOW_MS) {
      this.clients.delete(key);
      client = { start: now, count: 0 };
      this.clients.set(key, client);
      if (this.clients.size > MAX_CLIENTS) this.clients.delete(this.clients.keys().next().value!);
    }
    if (client.count >= REPORTS_PER_CLIENT || this.all.count >= REPORTS_PER_INSTANCE) return false;
    client.count += 1;
    this.all.count += 1;
    return true;
  }
}
