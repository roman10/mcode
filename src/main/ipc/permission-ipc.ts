import { typedHandle } from '../ipc-helpers';
import type { PermissionService } from '../permissions/permission-service';

export function registerPermissionIpc(permissions: PermissionService): void {
  typedHandle('permission:list', () => permissions.list());

  typedHandle('permission:respond', (sessionId, requestId, decision) => {
    if (typeof sessionId !== 'string' || typeof requestId !== 'string') return 'not-pending';
    if (decision !== 'allow' && decision !== 'deny') {
      throw new Error(`Invalid permission decision: ${String(decision)}`);
    }
    return permissions.respond(sessionId, requestId, decision);
  });
}
