// What a task run is told about app accounts outside its set (contracts/plugins.md, "Task runs"):
// a task run uses only the accounts every member of its task's team could use, worked out at its
// start. The rule itself is in sharing/lib/plugin-uses.ts (`taskRunAccounts`). Framework-free.

/** `plugin_calls.error_code` of a call that asked and didn't run: approved too late, or never answered. */
export type CanceledCode = 'task_team' | 'no_longer_allowed' | 'too_big' | 'replaced' | 'answered_first';

/** An account as these words need it. */
export interface OutsideAccount {
  handle: string;
  ownerKind: 'workspace' | 'person';
  ownerName: string | null;
}

/** The team a task folder is in: its path's first name (`/Sales/Leads` → Sales). */
export function teamOfFolder(path: string | null | undefined): string | null {
  const name = (path ?? '').split('/').find(Boolean);
  return name ?? null;
}

/**
 * Why a task run can't use an account outside its set, and what to do. Someone's own account in a
 * team with others: the team sees the run. Otherwise (someone's own in a one-person team, or a
 * workspace account) it came after the run's start: the task's next run can use it.
 */
export function outsideTaskText(account: OutsideAccount, folderPath: string | null | undefined, shared: boolean): string {
  if (account.ownerKind === 'person' && shared) {
    const team = teamOfFolder(folderPath);
    const owner = account.ownerName?.trim() ? `${account.ownerName.trim()}'s` : "someone's";
    return (
      `${account.handle} is ${owner} own account, and everyone on ${team ? `the ${team} team` : "this task's team"} sees what this task's runs do, ` +
      `so a task run can't use it. Use a workspace account the whole team can use, or do this from a chat instead.`
    );
  }
  return `${account.handle} was connected, or given to this task's folder, after this run started, so this run can't use it. The task's next run can.`;
}

/** `find_plugin_apis`'s `notConnected` words for a provider the run has no account of. */
export function notConnectedText(providerName: string, task: { shared: boolean } | null): string {
  return task?.shared
    ? `This run has no ${providerName} account the whole team of this task can use. An owner or admin can connect one for the team in Plugins.`
    : `This run has no ${providerName} account to use. Ask the person you work for to connect one in Plugins.`;
}

/** An action's `reason` (contracts/plugins.md, "Actions"): why a call that asked was canceled without running, or null. */
export function canceledReason(code: string | null, handle: string): string | null {
  if (code === 'task_team') return `It didn't run: by the time it was approved, not everyone on its task's team could use ${handle}.`;
  if (code === 'no_longer_allowed') return "It didn't run: by the time it was approved, the account or its rule no longer let it.";
  if (code === 'too_big') return "It didn't run: it was too big to keep once its agent had stopped waiting.";
  if (code === 'replaced') return "It didn't run: a newer version took its place.";
  if (code === 'answered_first') return "It wasn't asked: the one it would have replaced was answered first.";
  return null;
}
