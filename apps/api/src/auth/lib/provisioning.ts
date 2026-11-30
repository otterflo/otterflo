import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * A workspace being created by POST /v1/workspaces. Its storage workspace and General folder
 * already exist; Better Auth's hooks read this to give the workspace row the same id and to
 * create the General team on that folder.
 */
export interface WorkspaceProvisioning {
  workspaceId: string;
  generalRootId: string;
}

const store = new AsyncLocalStorage<WorkspaceProvisioning>();

/** Runs `fn` with a workspace provisioning in flight. */
export function withWorkspaceProvisioning<T>(job: WorkspaceProvisioning, fn: () => Promise<T>): Promise<T> {
  return store.run(job, fn);
}

/** The workspace provisioning in flight on this call path, if any. */
export function currentWorkspaceProvisioning(): WorkspaceProvisioning | undefined {
  return store.getStore();
}
