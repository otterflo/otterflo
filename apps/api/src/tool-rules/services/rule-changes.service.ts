import { Injectable } from '@nestjs/common';

/**
 * A counter per workspace that moves whenever something a run's rules come from changes here:
 * a tool rule (the workspace's or a person's, Always allow included) or the agent settings (the
 * highest run mode). Whoever keeps a run's rules for a moment (the MCP server) checks it, so a
 * change made through this API instance applies to the very next call. Other instances follow
 * when their copy lapses.
 */
@Injectable()
export class RuleChangesService {
  private readonly versions = new Map<string, number>();

  changed(workspaceId: string): void {
    const key = workspaceId.toLowerCase();
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
  }

  version(workspaceId: string): number {
    return this.versions.get(workspaceId.toLowerCase()) ?? 0;
  }
}
