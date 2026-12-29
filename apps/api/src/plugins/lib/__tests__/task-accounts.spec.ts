import { describe, expect, it } from 'vitest';
import { canceledReason, notConnectedText, outsideTaskText, teamOfFolder } from '../task-accounts.js';

describe('what a task run hears about accounts outside its set (contracts/plugins.md, "Task runs")', () => {
  it("says someone's own account shows to the whole team, and what to do instead", () => {
    expect(outsideTaskText({ handle: 'sam@acme.example', ownerKind: 'person', ownerName: 'Sam Taylor' }, '/Sales/Leads', true)).toBe(
      "sam@acme.example is Sam Taylor's own account, and everyone on the Sales team sees what this task's runs do, so a task run can't use it. " +
        'Use a workspace account the whole team can use, or do this from a chat instead.',
    );
    expect(outsideTaskText({ handle: 'sam@acme.example', ownerKind: 'person', ownerName: null }, null, true)).toContain("is someone's own account, and everyone on this task's team");
  });

  it('says an account that came after the run started waits for the next run', () => {
    const later = "Acme was connected, or given to this task's folder, after this run started, so this run can't use it. The task's next run can.";
    expect(outsideTaskText({ handle: 'Acme', ownerKind: 'workspace', ownerName: null }, '/Sales', true)).toBe(later);
    // Someone's own account in a one-person team is outside only when it was connected after the start.
    expect(outsideTaskText({ handle: 'Acme', ownerKind: 'person', ownerName: 'Sam Taylor' }, '/Support', false)).toBe(later);
  });

  it("tells a task run in a shared team that only the whole team's accounts help", () => {
    expect(notConnectedText('Gmail', { shared: true })).toBe(
      'This run has no Gmail account the whole team of this task can use. An owner or admin can connect one for the team in Plugins.',
    );
    expect(notConnectedText('Gmail', null)).toBe('This run has no Gmail account to use. Ask the person you work for to connect one in Plugins.');
    expect(notConnectedText('Gmail', { shared: false })).toBe(notConnectedText('Gmail', null));
  });

  it("gives a canceled action's reason in plain words, and none for other codes", () => {
    expect(canceledReason('task_team', 'alex@acme.example')).toBe("It didn't run: by the time it was approved, not everyone on its task's team could use alex@acme.example.");
    expect(canceledReason('no_longer_allowed', 'alex@acme.example')).toBe("It didn't run: by the time it was approved, the account or its rule no longer let it.");
    expect(canceledReason('too_big', 'alex@acme.example')).toBe("It didn't run: it was too big to keep once its agent had stopped waiting.");
    expect(canceledReason('replaced', 'alex@acme.example')).toBe("It didn't run: a newer version took its place.");
    expect(canceledReason('answered_first', 'alex@acme.example')).toBe("It wasn't asked: the one it would have replaced was answered first.");
    expect(canceledReason(null, 'alex@acme.example')).toBeNull();
    expect(canceledReason('rate_limited', 'alex@acme.example')).toBeNull();
  });

  it("reads a task folder's team from its path", () => {
    expect(teamOfFolder('/Sales/Leads')).toBe('Sales');
    expect(teamOfFolder('/General')).toBe('General');
    expect(teamOfFolder('')).toBeNull();
    expect(teamOfFolder(null)).toBeNull();
  });
});
