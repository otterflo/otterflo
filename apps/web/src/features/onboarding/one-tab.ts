/**
 * One tab at a time. With the setup open in two of them, Continue in both at once would make a
 * company twice, and invite everyone twice, where only the second invitation works. The other tab
 * waits, and then finds what is there. A browser without locks (an address without https) doesn't wait.
 */
export function oneTabAtATime<Result>(name: string, work: () => Promise<Result>): Promise<Result> {
  const { locks } = navigator as { locks?: LockManager };
  return locks ? locks.request(`otterflo.setup.${name}`, work) : work();
}
